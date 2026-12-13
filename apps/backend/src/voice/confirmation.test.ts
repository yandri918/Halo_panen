import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isExplicitFarmerConfirmation } from './agent.js';
import { runMigrations } from '../db/migrate.js';
import { pool } from '../db/pool.js';
import {
  calculateOfferForAgent,
  confirmOfferForAgent,
  getDashboardSummary,
  releaseExpiredReservations,
  resetDemoData,
  updatePurchaseRequirement,
} from '../db/repository.js';

describe('P0-1: Explicit Farmer Confirmation Guard', () => {
  it('accepts explicit affirmative confirmation utterances', () => {
    expect(isExplicitFarmerConfirmation('Ya, setuju')).toBe(true);
    expect(isExplicitFarmerConfirmation('Iya boleh kirim sekarang')).toBe(true);
    expect(isExplicitFarmerConfirmation('Oke deal')).toBe(true);
  });

  it('rejects empty, hesitant, negative, or revision utterances', () => {
    expect(isExplicitFarmerConfirmation('')).toBe(false);
    expect(isExplicitFarmerConfirmation('Tidak jadi dulu')).toBe(false);
    expect(isExplicitFarmerConfirmation('Tunggu sebentar, ubah jadi 100 kilo')).toBe(false);
    expect(isExplicitFarmerConfirmation('Bisa tawar jadi 40 ribu?')).toBe(false);
  });
});

describe('P0-2 & P1: Atomic Confirmation Validation, Idempotency & Reservation Expiry', () => {
  beforeAll(async () => {
    await runMigrations();
    await resetDemoData();
  });

  afterAll(async () => {
    await resetDemoData();
    await pool.end();
  });

  it('rejects confirmation when requirement is PAUSED mid-call', async () => {
    const quote = await calculateOfferForAgent({
      commodityCode: 'TOMAT',
      quantityKg: 100,
      transportMode: 'SELF_DELIVERY',
    });

    await updatePurchaseRequirement({
      commodityCode: 'TOMAT',
      targetKg: 800,
      budgetIdr: 8_000_000,
      status: 'PAUSED',
    });

    const result = await confirmOfferForAgent({
      commodityCode: 'TOMAT',
      farmerName: 'Pak Uji Pause',
      contact: '08120000001',
      location: 'Desa Uji',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'SELF_DELIVERY',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya, setuju',
      idempotencyKey: `conf-${quote.quoteId}`,
    });

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('PAUSED');

    await updatePurchaseRequirement({
      commodityCode: 'TOMAT',
      targetKg: 800,
      budgetIdr: 8_000_000,
      status: 'ACTIVE',
    });
  });

  it('rejects confirmation when quote is expired or quantity mismatches quote', async () => {
    const quote = await calculateOfferForAgent({
      commodityCode: 'TOMAT',
      quantityKg: 100,
      transportMode: 'PICKUP',
    });

    // Mismatched quantity (farmer changed to 120 without recalculating)
    const mismatch = await confirmOfferForAgent({
      commodityCode: 'TOMAT',
      farmerName: 'Pak Uji Mismatch',
      contact: '08120000002',
      location: 'Desa Uji',
      quantityKg: 120,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'PICKUP',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya setuju',
      idempotencyKey: `conf-${quote.quoteId}`,
    });
    expect(mismatch.confirmed).toBe(false);
    expect(mismatch.reason).toContain('tidak cocok');

    // Force quote expiration
    await pool.query(`UPDATE quotes SET expires_at = NOW() - INTERVAL '5 minutes' WHERE id = $1`, [
      quote.quoteId,
    ]);

    const expired = await confirmOfferForAgent({
      commodityCode: 'TOMAT',
      farmerName: 'Pak Uji Expired',
      contact: '08120000002',
      location: 'Desa Uji',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'PICKUP',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya setuju',
      idempotencyKey: `conf-${quote.quoteId}`,
    });
    expect(expired.confirmed).toBe(false);
    expect(expired.reason).toContain('habis');
  });

  it('deduplicates repeated confirmations by quoteId and releases expired reservations once', async () => {
    const before = await getDashboardSummary('TOMAT');
    const quote = await calculateOfferForAgent({
      commodityCode: 'TOMAT',
      quantityKg: 100,
      transportMode: 'SELF_DELIVERY',
    });

    const first = await confirmOfferForAgent({
      commodityCode: 'TOMAT',
      farmerName: 'Pak Uji Idempoten',
      contact: '08120000003',
      location: 'Desa Uji',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'SELF_DELIVERY',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya, setuju kirim',
      idempotencyKey: `conf-${quote.quoteId}`,
    });
    expect(first.confirmed).toBe(true);
    expect(first.deduplicated).toBe(false);

    // Retry same quoteId confirmation -> must deduplicate cleanly
    const second = await confirmOfferForAgent({
      commodityCode: 'TOMAT',
      farmerName: 'Pak Uji Idempoten',
      contact: '08120000003',
      location: 'Desa Uji',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'SELF_DELIVERY',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya, setuju kirim',
      idempotencyKey: `conf-${quote.quoteId}`,
    });
    expect(second.confirmed).toBe(true);
    expect(second.deduplicated).toBe(true);
    expect(second.offerId).toBe(first.offerId);

    const duringHold = await getDashboardSummary('TOMAT');
    expect(duringHold.requirement.remainingKg).toBe(before.requirement.remainingKg - 100);

    // Force reservation expiry and verify capacity returns exactly once
    await pool.query(
      `UPDATE capacity_reservations SET expires_at = NOW() - INTERVAL '1 minute' WHERE offer_id = $1`,
      [first.offerId]
    );
    const releasedCount1 = await releaseExpiredReservations();
    const releasedCount2 = await releaseExpiredReservations();
    expect(releasedCount1).toBe(1);
    expect(releasedCount2).toBe(0);

    const afterExpiry = await getDashboardSummary('TOMAT');
    expect(afterExpiry.requirement.remainingKg).toBe(before.requirement.remainingKg);
  });
});
