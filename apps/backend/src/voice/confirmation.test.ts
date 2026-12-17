import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAgentSession,
  isExplicitFarmerConfirmation,
  markReadbackInterrupted,
} from './agent.js';
import { runMigrations } from '../db/migrate.js';
import { getDatabaseUrl, pool } from '../db/pool.js';
import {
  calculateOfferForAgent,
  confirmOfferForAgent,
  decideOffer,
  DomainConflictError,
  getDashboardSummary,
  releaseExpiredReservations,
  resetDemoData,
  updatePurchaseRequirement,
} from '../db/repository.js';

const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres']);

function isSafeTestDatabase(): { safe: boolean; reason?: string } {
  if (process.env.TEST_DATABASE_URL) {
    return { safe: true };
  }
  try {
    const url = new URL(getDatabaseUrl());
    const host = url.hostname.toLowerCase();
    if (LOCAL_DB_HOSTS.has(host)) {
      return { safe: true };
    }
    return {
      safe: false,
      reason: `Skipping DB-mutating tests: DATABASE_URL points to non-local host "${host}". Set TEST_DATABASE_URL to run against a dedicated test database.`,
    };
  } catch {
    return {
      safe: false,
      reason: 'Skipping DB-mutating tests: DATABASE_URL is missing or invalid.',
    };
  }
}

const dbSafety = isSafeTestDatabase();
if (!dbSafety.safe && dbSafety.reason) {
  console.warn(`[confirmation.test.ts] ${dbSafety.reason}`);
}
const describeDb = dbSafety.safe ? describe : describe.skip;

describe('R-05 & R-06: Strict Confirmation Classifier & Interrupt Invalidation', () => {
  it('accepts only unambiguous affirmative confirmations', () => {
    expect(isExplicitFarmerConfirmation('Iya, saya setuju dengan penawaran tersebut.')).toBe(true);
    expect(isExplicitFarmerConfirmation('Ya, setuju')).toBe(true);
    expect(isExplicitFarmerConfirmation('Oke deal')).toBe(true);
    expect(isExplicitFarmerConfirmation('Yes, I agree')).toBe(true);
  });

  it('rejects questions, conditionals, hesitation, and negotiations (R-05)', () => {
    expect(isExplicitFarmerConfirmation('')).toBe(false);
    expect(isExplicitFarmerConfirmation('Boleh saya pikir dulu?')).toBe(false);
    expect(isExplicitFarmerConfirmation('Kirim ke mana barangnya?')).toBe(false);
    expect(isExplicitFarmerConfirmation('Kalau saya setuju, kapan dibayar?')).toBe(false);
    expect(isExplicitFarmerConfirmation('Ya, tapi harganya naik sedikit.')).toBe(false);
    expect(isExplicitFarmerConfirmation('Saya masih pikir-pikir ya.')).toBe(false);
    expect(isExplicitFarmerConfirmation('Tidak jadi dulu')).toBe(false);
  });

  it('invalidates AWAITING_CONFIRMATION stage when caller interrupts readback (R-06)', () => {
    const session = createAgentSession('sim-interrupt');
    session.stage = 'AWAITING_CONFIRMATION';
    session.summaryCompleted = true;

    markReadbackInterrupted(session);

    expect(session.summaryCompleted).toBe(false);
    expect(session.stage).toBe('COLLECTING');
  });
});

describeDb('P0-2, R-07 & R-08: Atomic Validation, Expiry Guard & True Concurrency', () => {
  beforeAll(async () => {
    await runMigrations();
    await resetDemoData();
  });

  afterAll(async () => {
    await resetDemoData();
    await pool.end();
  });

  it('rejects confirmation when requirement is PAUSED mid-call (P0-2)', async () => {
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

  it('rejects confirmation when quote is expired or quantity mismatches quote (P0-2)', async () => {
    const quote = await calculateOfferForAgent({
      commodityCode: 'TOMAT',
      quantityKg: 100,
      transportMode: 'PICKUP',
    });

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

  it('R-08 #1: two simultaneous confirmations with same quoteId create exactly one offer', async () => {
    await resetDemoData();
    const quote = await calculateOfferForAgent({
      commodityCode: 'TOMAT',
      quantityKg: 100,
      transportMode: 'SELF_DELIVERY',
    });

    const payload = {
      commodityCode: 'TOMAT',
      farmerName: 'Pak Simultan',
      contact: '08120000010',
      location: 'Desa Simultan',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'SELF_DELIVERY' as const,
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya, setuju',
      idempotencyKey: `conf-${quote.quoteId}`,
    };

    const [r1, r2] = await Promise.all([
      confirmOfferForAgent(payload),
      confirmOfferForAgent(payload),
    ]);

    expect(r1.confirmed).toBe(true);
    expect(r2.confirmed).toBe(true);
    expect(r1.offerId).toBe(r2.offerId);
    expect([r1.deduplicated, r2.deduplicated].sort()).toEqual([false, true]);
  });

  it('R-08 #2: two farmers racing for remaining 100 kg never overbook', async () => {
    await resetDemoData();
    await updatePurchaseRequirement({
      commodityCode: 'BUNCIS',
      targetKg: 100,
      budgetIdr: 5_000_000,
      status: 'ACTIVE',
    });

    const [q1, q2] = await Promise.all([
      calculateOfferForAgent({
        commodityCode: 'BUNCIS',
        quantityKg: 80,
        transportMode: 'SELF_DELIVERY',
      }),
      calculateOfferForAgent({
        commodityCode: 'BUNCIS',
        quantityKg: 80,
        transportMode: 'SELF_DELIVERY',
      }),
    ]);

    const [c1, c2] = await Promise.all([
      confirmOfferForAgent({
        commodityCode: 'BUNCIS',
        farmerName: 'Petani A',
        contact: '08120000021',
        location: 'Desa A',
        quantityKg: 80,
        pricePerKgIdr: q1.decision.offeredPricePerKgIdr,
        transportMode: 'SELF_DELIVERY',
        readyDate: '2026-12-14',
        quoteId: q1.quoteId,
        confirmationTranscript: 'Ya setuju',
        idempotencyKey: `conf-${q1.quoteId}`,
      }),
      confirmOfferForAgent({
        commodityCode: 'BUNCIS',
        farmerName: 'Petani B',
        contact: '08120000022',
        location: 'Desa B',
        quantityKg: 80,
        pricePerKgIdr: q2.decision.offeredPricePerKgIdr,
        transportMode: 'SELF_DELIVERY',
        readyDate: '2026-12-14',
        quoteId: q2.quoteId,
        confirmationTranscript: 'Ya setuju',
        idempotencyKey: `conf-${q2.quoteId}`,
      }),
    ]);

    const confirmedCount = [c1, c2].filter((r) => r.confirmed).length;
    expect(confirmedCount).toBe(1);

    const summary = await getDashboardSummary('BUNCIS');
    expect(summary.requirement.heldKg).toBe(80);
    expect(summary.requirement.remainingKg).toBe(20);
  });

  it('R-08 #3: operator pausing purchasing concurrently with confirmation maintains consistency', async () => {
    await resetDemoData();
    const quote = await calculateOfferForAgent({
      commodityCode: 'WORTEL',
      quantityKg: 50,
      transportMode: 'PICKUP',
    });

    const [, confirmResult] = await Promise.all([
      updatePurchaseRequirement({
        commodityCode: 'WORTEL',
        targetKg: 700,
        budgetIdr: 9_500_000,
        status: 'PAUSED',
      }),
      confirmOfferForAgent({
        commodityCode: 'WORTEL',
        farmerName: 'Petani Pause Race',
        contact: '08120000030',
        location: 'Desa C',
        quantityKg: 50,
        pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
        transportMode: 'PICKUP',
        readyDate: '2026-12-14',
        quoteId: quote.quoteId,
        confirmationTranscript: 'Ya setuju',
        idempotencyKey: `conf-${quote.quoteId}`,
      }),
    ]);

    // After PAUSED is committed, any subsequent confirmation MUST be rejected
    const quoteAfterPause = await calculateOfferForAgent({
      commodityCode: 'WORTEL',
      quantityKg: 50,
      transportMode: 'PICKUP',
    });
    const afterPause = await confirmOfferForAgent({
      commodityCode: 'WORTEL',
      farmerName: 'Petani After Pause',
      contact: '08120000031',
      location: 'Desa D',
      quantityKg: 50,
      pricePerKgIdr: quoteAfterPause.decision.offeredPricePerKgIdr,
      transportMode: 'PICKUP',
      readyDate: '2026-12-14',
      quoteId: quoteAfterPause.quoteId,
      confirmationTranscript: 'Ya setuju',
      idempotencyKey: `conf-${quoteAfterPause.quoteId}`,
    });
    expect(afterPause.confirmed).toBe(false);
    expect(afterPause.reason).toContain('PAUSED');
    expect(typeof confirmResult.confirmed).toBe('boolean');
  });

  it('R-07 & R-08 #4: operator cannot accept an offer whose reservation just expired', async () => {
    await resetDemoData();
    const before = await getDashboardSummary('TOMAT');
    const quote = await calculateOfferForAgent({
      commodityCode: 'TOMAT',
      quantityKg: 100,
      transportMode: 'SELF_DELIVERY',
    });
    const confirmed = await confirmOfferForAgent({
      commodityCode: 'TOMAT',
      farmerName: 'Pak Expired Offer',
      contact: '08120000040',
      location: 'Desa E',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'SELF_DELIVERY',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya, setuju',
      idempotencyKey: `conf-${quote.quoteId}`,
    });
    expect(confirmed.confirmed).toBe(true);

    // Force reservation expiry right before operator clicks accept
    await pool.query(
      `UPDATE capacity_reservations SET expires_at = NOW() - INTERVAL '1 minute' WHERE offer_id = $1`,
      [confirmed.offerId]
    );

    await expect(
      decideOffer(confirmed.offerId!, 'ACCEPT_CONDITIONAL', 'Coba terima kedaluwarsa')
    ).rejects.toThrow(DomainConflictError);

    // Verify capacity was released cleanly and remains intact
    const releasedAgain = await releaseExpiredReservations();
    expect(releasedAgain).toBe(0);
    const after = await getDashboardSummary('TOMAT');
    expect(after.requirement.remainingKg).toBe(before.requirement.remainingKg);
  });

  it('R-08 #5: two operators accepting the same offer simultaneously produce exactly one final decision', async () => {
    await resetDemoData();
    const quote = await calculateOfferForAgent({
      commodityCode: 'KENTANG',
      quantityKg: 100,
      transportMode: 'SELF_DELIVERY',
    });
    const confirmed = await confirmOfferForAgent({
      commodityCode: 'KENTANG',
      farmerName: 'Pak Dual Operator',
      contact: '08120000050',
      location: 'Desa F',
      quantityKg: 100,
      pricePerKgIdr: quote.decision.offeredPricePerKgIdr,
      transportMode: 'SELF_DELIVERY',
      readyDate: '2026-12-14',
      quoteId: quote.quoteId,
      confirmationTranscript: 'Ya, setuju',
      idempotencyKey: `conf-${quote.quoteId}`,
    });
    expect(confirmed.confirmed).toBe(true);

    const settled = await Promise.allSettled([
      decideOffer(confirmed.offerId!, 'ACCEPT_CONDITIONAL', 'Operator 1'),
      decideOffer(confirmed.offerId!, 'ACCEPT_CONDITIONAL', 'Operator 2'),
    ]);

    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const after = await getDashboardSummary('KENTANG');
    expect(after.requirement.approvedKg).toBe(100);
    expect(after.requirement.heldKg).toBe(0);
  });
});
