import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { calculateSuggestedMaxPrice, evaluateOffer } from '../domain/pricing-engine.js';
import {
  type MarketLevel,
  scrapePublicPriceUrl,
  validateObservation,
} from '../market/importer.js';
import { pool } from './pool.js';

export type OfferStatus =
  | 'PENDING_APPROVAL'
  | 'EXCEPTION_REQUESTED'
  | 'ACCEPTED_CONDITIONAL'
  | 'REJECTED';

export interface DashboardSummary {
  isDemoData: boolean;
  organization: {
    name: string;
    regionCode: string;
    timezone: string;
  };
  requirement: {
    id: string;
    commodityName: string;
    periodLabel: string;
    targetKg: number;
    approvedKg: number;
    heldKg: number;
    remainingKg: number;
    budgetIdr: number;
    spentIdr: number;
    heldBudgetIdr: number;
    remainingBudgetIdr: number;
    status: string;
  };
  marketReference: {
    source: string;
    sourceUrl: string;
    observedDate: string;
    fetchedAtUtc: string;
    region: string;
    marketLevel: 'PRODUCER' | 'WHOLESALE' | 'RETAIL';
    priceIdr: number;
    unit: string;
    validationStatus: string;
    isStale: boolean;
    note: string;
  };
  activePolicy: {
    version: number;
    estimatedSellingPriceIdr: number;
    handlingCostIdr: number;
    transportCostIdr: number;
    shrinkagePercent: number;
    targetMarginIdr: number;
    initialPriceIdr: number;
    maxPriceIdr: number;
    concessionStepIdr: number;
    selfDeliveryBonusIdr: number;
    qualityCriteria: string;
    reservationTtlMinutes: number;
    activatedAtUtc: string;
  };
  offers: Array<{
    id: string;
    farmerName: string;
    location: string;
    quantityKg: number;
    pricePerKgIdr: number;
    transportMode: 'SELF_DELIVERY' | 'PICKUP';
    status: OfferStatus;
    readyDate: string;
    policyVersion: number;
    summary: string;
    exceptionReason?: string;
    decisionNote?: string;
  }>;
  auditEvents: Array<{
    id: string;
    timestampUtc: string;
    actor: string;
    eventType: string;
    entityId: string;
    policyVersion: number;
    detail: string;
  }>;
  importRuns: Array<{
    id: string;
    source: string;
    startedAtUtc: string;
    finishedAtUtc: string | null;
    status: string;
    rowCount: number;
    errorSummary: string | null;
  }>;
}

const DEMO_ORG_ID = '11111111-1111-4111-8111-111111111111';
const DEMO_USER_ID = '22222222-2222-4222-8222-222222222222';
const DEMO_REQ_ID = '33333333-3333-4333-8333-333333333333';
const DEMO_POLICY_ID = '44444444-4444-4444-8444-444444444444';
const DEMO_FARMER_1 = '55555555-5555-4555-8555-555555555501';
const DEMO_FARMER_2 = '55555555-5555-4555-8555-555555555502';
const DEMO_FARMER_3 = '55555555-5555-4555-8555-555555555503';
const DEMO_OFFER_1 = '66666666-6666-4666-8666-666666666601';
const DEMO_OFFER_2 = '66666666-6666-4666-8666-666666666602';
const DEMO_OFFER_3 = '66666666-6666-4666-8666-666666666603';
const COMMODITY_CODE = 'CABAI_MERAH_KERITING';

async function seedDemoWithinClient(client: PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO organizations (id, name, region_code, timezone, is_demo)
     VALUES ($1, $2, $3, $4, TRUE)
     ON CONFLICT (id) DO NOTHING`,
    [
      DEMO_ORG_ID,
      'Pengepul Tani Sejahtera (DEMO)',
      'ID-DEMO-01',
      process.env.DEFAULT_TIMEZONE ?? 'Asia/Jayapura',
    ]
  );

  await client.query(
    `INSERT INTO users (id, organization_id, role, auth_reference, display_name)
     VALUES ($1, $2, 'OPERATOR', 'demo-operator', 'Operator (DEMO)')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_USER_ID, DEMO_ORG_ID]
  );

  await client.query(
    `INSERT INTO commodities (code, standard_name, aliases, base_unit)
     VALUES ($1, 'Cabai Merah Keriting', '["cabai keriting", "cabe merah keriting"]'::jsonb, 'kg')
     ON CONFLICT (code) DO NOTHING`,
    [COMMODITY_CODE]
  );

  await client.query(
    `INSERT INTO market_observations
      (source, source_url, observed_date, commodity_code, source_commodity_name, region_code, market_level, unit, price_idr, validation_status)
     VALUES
      ('Dataset Contoh Lokal (Fallback, belum terhubung API PIHPS resmi)', 'https://www.bi.go.id/hargapangan', '2026-12-12', $1, 'Cabai Merah Keriting', 'ID-DEMO-01', 'WHOLESALE', 'kg', 46000, 'DEMO')
     ON CONFLICT (source, observed_date, commodity_code, region_code, market_level, unit) DO NOTHING`,
    [COMMODITY_CODE]
  );

  await client.query(
    `INSERT INTO purchase_requirements (id, organization_id, commodity_code, period_start, period_end, target_kg, budget_idr, status)
     VALUES ($1, $2, $3, '2026-12-12', '2026-12-14', 500.000, 20000000, 'ACTIVE')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_REQ_ID, DEMO_ORG_ID, COMMODITY_CODE]
  );

  await client.query(
    `INSERT INTO purchase_policies
      (id, requirement_id, version, initial_price_idr, max_price_idr, concession_step_idr, self_delivery_bonus_idr,
       handling_cost_idr, transport_cost_idr, shrinkage_reserve_idr, target_margin_idr, estimated_selling_price_idr,
       shrinkage_percent, quality_criteria, reservation_ttl_minutes, is_active, activated_by, activated_at)
     VALUES
      ($1, $2, 1, 36000, 40000, 1000, 1500, 1500, 2000, 2400, 2000, 48000, 5.0,
       'Segar, kering permukaan, tidak busuk, petikan pagi atau sore', 30, TRUE, $3, '2026-12-12T00:00:00Z')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_POLICY_ID, DEMO_REQ_ID, DEMO_USER_ID]
  );

  const farmers = [
    [DEMO_FARMER_1, 'Pak Slamet (DEMO)', '+62812****0001', 'demo-hash-1', 'Desa Sumber Makmur'],
    [DEMO_FARMER_2, 'Bu Rohana (DEMO)', '+62812****0002', 'demo-hash-2', 'Kecamatan Karang Tengah'],
    [DEMO_FARMER_3, 'Pak Hendra (DEMO)', '+62812****0003', 'demo-hash-3', 'Desa Tegalrejo'],
  ] as const;

  for (const [id, name, masked, hash, loc] of farmers) {
    await client.query(
      `INSERT INTO farmers (id, organization_id, name, contact_masked, contact_hash, location, verification_status)
       VALUES ($1, $2, $3, $4, $5, $6, 'UNVERIFIED')
       ON CONFLICT (id) DO NOTHING`,
      [id, DEMO_ORG_ID, name, masked, hash, loc]
    );
  }

  await client.query(
    `INSERT INTO offers
      (id, organization_id, farmer_id, requirement_id, status, quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
     VALUES
      ($1, $2, $3, $4, 'PENDING_APPROVAL', 100.000, 37500, 'SELF_DELIVERY', '2026-12-13',
       'Petani menawarkan 1 kuintal (100 kg), antar sendiri besok pagi. Sudah konfirmasi lewat telepon.', 'demo-offer-1')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_OFFER_1, DEMO_ORG_ID, DEMO_FARMER_1, DEMO_REQ_ID]
  );

  await client.query(
    `INSERT INTO offers
      (id, organization_id, farmer_id, requirement_id, status, quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, exception_reason, idempotency_key)
     VALUES
      ($1, $2, $3, $4, 'EXCEPTION_REQUESTED', 80.000, 42000, 'PICKUP', '2026-12-13',
       'Petani meminta Rp 42.000/kg untuk 80 kg dengan penjemputan. Melebihi batas kebijakan aktif sehingga tidak menahan kapasitas.',
       'Permintaan harga melebihi batas kebijakan versi 1.', 'demo-offer-2')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_OFFER_2, DEMO_ORG_ID, DEMO_FARMER_2, DEMO_REQ_ID]
  );

  await client.query(
    `INSERT INTO offers
      (id, organization_id, farmer_id, requirement_id, status, quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
     VALUES
      ($1, $2, $3, $4, 'ACCEPTED_CONDITIONAL', 150.000, 37000, 'SELF_DELIVERY', '2026-12-12',
       'Disetujui bersyarat untuk 150 kg, menunggu pemeriksaan mutu dan timbang aktual saat barang tiba.', 'demo-offer-3')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_OFFER_3, DEMO_ORG_ID, DEMO_FARMER_3, DEMO_REQ_ID]
  );

  await client.query(
    `INSERT INTO capacity_reservations (offer_id, requirement_id, quantity_kg, amount_idr, expires_at, status)
     VALUES
      ($1, $2, 100.000, 3750000, NOW() + INTERVAL '30 minutes', 'HELD'),
      ($3, $2, 150.000, 5550000, NOW() + INTERVAL '1 day', 'ALLOCATED')
     ON CONFLICT (offer_id) DO NOTHING`,
    [DEMO_OFFER_1, DEMO_REQ_ID, DEMO_OFFER_3]
  );

  const existingAudits = await client.query(
    'SELECT COUNT(*)::int AS cnt FROM audit_events WHERE organization_id = $1',
    [DEMO_ORG_ID]
  );
  if ((existingAudits.rows[0]?.cnt ?? 0) === 0) {
    await client.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
       VALUES
        ($1, 'OPERATOR', 'Operator (DEMO)', 'POLICY_ACTIVATED', 'purchase_requirement', $2, 1,
         '{"detail": "Kebijakan versi 1 diaktifkan: harga awal Rp 36.000/kg, batas Rp 40.000/kg."}'::jsonb),
        ($1, 'OPERATOR', 'Operator (DEMO)', 'OFFER_ACCEPTED_CONDITIONAL', 'offer', $3, 1,
         '{"detail": "Menyetujui penawaran 150 kg dari Pak Hendra (DEMO) dengan syarat pemeriksaan mutu."}'::jsonb)`,
      [DEMO_ORG_ID, DEMO_REQ_ID, DEMO_OFFER_3]
    );
  }
}

export async function ensureDemoSeeded(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const orgCheck = await client.query('SELECT 1 FROM organizations WHERE id = $1', [DEMO_ORG_ID]);
    if (orgCheck.rowCount === 0) {
      await seedDemoWithinClient(client);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function resetDemoData(): Promise<DashboardSummary> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Delete only demo organization data so real operational data is never touched (FR-13)
    await client.query('DELETE FROM audit_events WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query('DELETE FROM capacity_reservations WHERE requirement_id = $1', [DEMO_REQ_ID]);
    await client.query('DELETE FROM offers WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query('DELETE FROM purchase_policies WHERE requirement_id = $1', [DEMO_REQ_ID]);
    await client.query('DELETE FROM purchase_requirements WHERE id = $1', [DEMO_REQ_ID]);
    await client.query('DELETE FROM farmers WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query('DELETE FROM users WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query('DELETE FROM organizations WHERE id = $1', [DEMO_ORG_ID]);
    await seedDemoWithinClient(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return getDashboardSummary();
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  await ensureDemoSeeded();

  const orgRes = await pool.query(
    'SELECT id, name, region_code, timezone, is_demo FROM organizations WHERE id = $1',
    [DEMO_ORG_ID]
  );
  const org = orgRes.rows[0];

  const reqRes = await pool.query(
    `SELECT pr.id, pr.target_kg, pr.budget_idr, pr.status, pr.period_start, pr.period_end, c.standard_name
     FROM purchase_requirements pr
     JOIN commodities c ON c.code = pr.commodity_code
     WHERE pr.id = $1`,
    [DEMO_REQ_ID]
  );
  const reqRow = reqRes.rows[0];

  const capRes = await pool.query(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'ALLOCATED' THEN quantity_kg ELSE 0 END), 0)::float8 AS approved_kg,
       COALESCE(SUM(CASE WHEN status = 'HELD' THEN quantity_kg ELSE 0 END), 0)::float8 AS held_kg,
       COALESCE(SUM(CASE WHEN status = 'ALLOCATED' THEN amount_idr ELSE 0 END), 0)::bigint AS spent_idr,
       COALESCE(SUM(CASE WHEN status = 'HELD' THEN amount_idr ELSE 0 END), 0)::bigint AS held_budget_idr
     FROM capacity_reservations
     WHERE requirement_id = $1`,
    [DEMO_REQ_ID]
  );
  const cap = capRes.rows[0];

  const targetKg = Number(reqRow.target_kg);
  const approvedKg = Number(cap.approved_kg);
  const heldKg = Number(cap.held_kg);
  const budgetIdr = Number(reqRow.budget_idr);
  const spentIdr = Number(cap.spent_idr);
  const heldBudgetIdr = Number(cap.held_budget_idr);

  const policyRes = await pool.query(
    `SELECT version, initial_price_idr, max_price_idr, concession_step_idr, self_delivery_bonus_idr,
            handling_cost_idr, transport_cost_idr, target_margin_idr, estimated_selling_price_idr,
            shrinkage_percent, quality_criteria, reservation_ttl_minutes, activated_at
     FROM purchase_policies
     WHERE requirement_id = $1 AND is_active = TRUE
     ORDER BY version DESC
     LIMIT 1`,
    [DEMO_REQ_ID]
  );
  const pol = policyRes.rows[0];

  const marketRes = await pool.query(
    `SELECT source, source_url, observed_date::text AS observed_date, fetched_at, region_code,
            market_level, unit, price_idr, validation_status
     FROM market_observations
     WHERE commodity_code = $1 AND region_code = $2 AND validation_status IN ('VALID', 'DEMO')
     ORDER BY CASE WHEN validation_status = 'VALID' THEN 0 ELSE 1 END, observed_date DESC, fetched_at DESC
     LIMIT 1`,
    [COMMODITY_CODE, org.region_code]
  );
  const mkt = marketRes.rows[0];
  const staleHours = Number(process.env.PRICE_STALE_HOURS ?? 48);
  const ageHours = (Date.now() - new Date(mkt.fetched_at).getTime()) / (1000 * 60 * 60);

  const offersRes = await pool.query(
    `SELECT o.id, f.name AS farmer_name, f.location, o.quantity_kg::float8 AS quantity_kg,
            o.price_per_kg_idr, o.transport_mode, o.status, o.ready_date::text AS ready_date,
            o.quality_notes, o.exception_reason
     FROM offers o
     JOIN farmers f ON f.id = o.farmer_id
     WHERE o.requirement_id = $1 AND o.status <> 'DRAFT'
     ORDER BY o.created_at DESC`,
    [DEMO_REQ_ID]
  );

  const auditRes = await pool.query(
    `SELECT id, created_at, actor_id, event_type, entity_id, policy_version, payload
     FROM audit_events
     WHERE organization_id = $1
     ORDER BY created_at DESC
     LIMIT 25`,
    [DEMO_ORG_ID]
  );

  const importRunsRes = await pool.query(
    `SELECT id, source, started_at, finished_at, status, row_count, error_summary
     FROM import_runs
     ORDER BY started_at DESC
     LIMIT 10`
  );

  return {
    isDemoData: Boolean(org.is_demo),
    organization: {
      name: org.name,
      regionCode: org.region_code,
      timezone: org.timezone,
    },
    requirement: {
      id: reqRow.id,
      commodityName: reqRow.standard_name,
      periodLabel: '12 sampai 14 Desember 2026',
      targetKg,
      approvedKg,
      heldKg,
      remainingKg: Math.max(0, targetKg - approvedKg - heldKg),
      budgetIdr,
      spentIdr,
      heldBudgetIdr,
      remainingBudgetIdr: Math.max(0, budgetIdr - spentIdr - heldBudgetIdr),
      status: reqRow.status,
    },
    marketReference: {
      source: mkt.source,
      sourceUrl: mkt.source_url,
      observedDate: mkt.observed_date,
      fetchedAtUtc: new Date(mkt.fetched_at).toISOString(),
      region: mkt.source.toLowerCase().includes('siskaperbapo')
        ? 'Jawa Timur (Rata-rata Provinsi)'
        : 'Wilayah Contoh',
      marketLevel: mkt.market_level,
      priceIdr: Number(mkt.price_idr),
      unit: mkt.unit,
      validationStatus: mkt.validation_status,
      isStale: ageHours > staleHours && mkt.validation_status !== 'DEMO',
      note: 'Referensi pasar tidak spesifik grade mutu internal. Harga resmi bukan jaminan transaksi.',
    },
    activePolicy: {
      version: Number(pol.version),
      estimatedSellingPriceIdr: Number(pol.estimated_selling_price_idr),
      handlingCostIdr: Number(pol.handling_cost_idr),
      transportCostIdr: Number(pol.transport_cost_idr),
      shrinkagePercent: Number(pol.shrinkage_percent),
      targetMarginIdr: Number(pol.target_margin_idr),
      initialPriceIdr: Number(pol.initial_price_idr),
      maxPriceIdr: Number(pol.max_price_idr),
      concessionStepIdr: Number(pol.concession_step_idr),
      selfDeliveryBonusIdr: Number(pol.self_delivery_bonus_idr),
      qualityCriteria: pol.quality_criteria,
      reservationTtlMinutes: Number(pol.reservation_ttl_minutes),
      activatedAtUtc: new Date(pol.activated_at).toISOString(),
    },
    offers: offersRes.rows.map((row) => ({
      id: row.id,
      farmerName: row.farmer_name,
      location: row.location ?? 'Wilayah Contoh',
      quantityKg: Number(row.quantity_kg),
      pricePerKgIdr: Number(row.price_per_kg_idr),
      transportMode: row.transport_mode,
      status: row.status,
      readyDate: row.ready_date,
      policyVersion: Number(pol.version),
      summary: row.quality_notes ?? '',
      exceptionReason: row.exception_reason ?? undefined,
    })),
    auditEvents: auditRes.rows.map((row) => ({
      id: row.id,
      timestampUtc: new Date(row.created_at).toISOString(),
      actor: row.actor_id,
      eventType: row.event_type,
      entityId: row.entity_id,
      policyVersion: Number(row.policy_version ?? 1),
      detail: String((row.payload as { detail?: string })?.detail ?? row.event_type),
    })),
    importRuns: importRunsRes.rows.map((row) => ({
      id: row.id,
      source: row.source,
      startedAtUtc: new Date(row.started_at).toISOString(),
      finishedAtUtc: row.finished_at ? new Date(row.finished_at).toISOString() : null,
      status: row.status,
      rowCount: Number(row.row_count ?? 0),
      errorSummary: row.error_summary ?? null,
    })),
  };
}

export class DomainConflictError extends Error {}
export class NotFoundError extends Error {}

export async function decideOffer(
  offerId: string,
  decision: 'ACCEPT_CONDITIONAL' | 'REJECT',
  note?: string
): Promise<DashboardSummary> {
  await ensureDemoSeeded();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lock requirement row first so concurrent decisions/calls cannot overbook capacity (FR-09)
    const reqLock = await client.query(
      'SELECT id, target_kg, budget_idr FROM purchase_requirements WHERE id = $1 FOR UPDATE',
      [DEMO_REQ_ID]
    );
    const reqRow = reqLock.rows[0];

    const offerRes = await client.query(
      `SELECT o.id, o.status, o.quantity_kg::float8 AS quantity_kg, o.price_per_kg_idr, f.name AS farmer_name
       FROM offers o
       JOIN farmers f ON f.id = o.farmer_id
       WHERE o.id = $1 AND o.requirement_id = $2
       FOR UPDATE OF o`,
      [offerId, DEMO_REQ_ID]
    );
    if (offerRes.rowCount === 0) {
      throw new NotFoundError('Penawaran tidak ditemukan.');
    }

    const offer = offerRes.rows[0];
    if (offer.status === 'ACCEPTED_CONDITIONAL' || offer.status === 'REJECTED') {
      throw new DomainConflictError('Penawaran ini sudah diputuskan sebelumnya.');
    }

    const polRes = await client.query(
      'SELECT version FROM purchase_policies WHERE requirement_id = $1 AND is_active = TRUE ORDER BY version DESC LIMIT 1',
      [DEMO_REQ_ID]
    );
    const policyVersion = Number(polRes.rows[0]?.version ?? 1);
    const qtyKg = Number(offer.quantity_kg);
    const priceIdr = Number(offer.price_per_kg_idr);
    const amountIdr = Math.round(qtyKg * priceIdr);

    if (decision === 'ACCEPT_CONDITIONAL') {
      const capRes = await client.query(
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('ALLOCATED', 'HELD') AND offer_id <> $2 THEN quantity_kg ELSE 0 END), 0)::float8 AS committed_kg,
           COALESCE(SUM(CASE WHEN status IN ('ALLOCATED', 'HELD') AND offer_id <> $2 THEN amount_idr ELSE 0 END), 0)::bigint AS committed_idr
         FROM capacity_reservations
         WHERE requirement_id = $1`,
        [DEMO_REQ_ID, offerId]
      );
      const committedKg = Number(capRes.rows[0].committed_kg);
      const committedIdr = Number(capRes.rows[0].committed_idr);

      if (
        committedKg + qtyKg > Number(reqRow.target_kg) ||
        committedIdr + amountIdr > Number(reqRow.budget_idr)
      ) {
        throw new DomainConflictError(
          'Kapasitas volume atau sisa anggaran tidak mencukupi untuk menerima penawaran ini.'
        );
      }

      await client.query(
        `UPDATE offers SET status = 'ACCEPTED_CONDITIONAL', updated_at = NOW() WHERE id = $1`,
        [offerId]
      );

      await client.query(
        `INSERT INTO capacity_reservations (offer_id, requirement_id, quantity_kg, amount_idr, expires_at, status)
         VALUES ($1, $2, $3, $4, NOW() + INTERVAL '7 days', 'ALLOCATED')
         ON CONFLICT (offer_id) DO UPDATE SET status = 'ALLOCATED', released_at = NULL`,
        [offerId, DEMO_REQ_ID, qtyKg, amountIdr]
      );

      const finalNote = note || 'Disetujui bersyarat menunggu timbang dan cek mutu.';
      await client.query(
        `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
         VALUES ($1, 'OPERATOR', 'Operator (DEMO)', 'OFFER_ACCEPTED_CONDITIONAL', 'offer', $2, $3, $4::jsonb)`,
        [
          DEMO_ORG_ID,
          offerId,
          policyVersion,
          JSON.stringify({
            detail: `Menerima penawaran ${qtyKg} kg Rp ${priceIdr.toLocaleString('id-ID')}/kg (${offer.farmer_name}). ${finalNote}`,
          }),
        ]
      );
    } else {
      await client.query(
        `UPDATE offers SET status = 'REJECTED', updated_at = NOW() WHERE id = $1`,
        [offerId]
      );

      await client.query(
        `UPDATE capacity_reservations
         SET status = 'RELEASED', released_at = NOW()
         WHERE offer_id = $1 AND status IN ('HELD', 'ALLOCATED')`,
        [offerId]
      );

      const finalNote = note || 'Ditolak oleh operator.';
      await client.query(
        `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
         VALUES ($1, 'OPERATOR', 'Operator (DEMO)', 'OFFER_REJECTED', 'offer', $2, $3, $4::jsonb)`,
        [
          DEMO_ORG_ID,
          offerId,
          policyVersion,
          JSON.stringify({
            detail: `Menolak penawaran ${qtyKg} kg (${offer.farmer_name}). Alasan: ${finalNote}`,
          }),
        ]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return getDashboardSummary();
}

export async function activateNewPolicy(input: {
  estimatedSellingPriceIdr: number;
  handlingCostIdr: number;
  transportCostIdr: number;
  shrinkagePercent: number;
  targetMarginIdr: number;
  initialPriceIdr: number;
  maxPriceIdr: number;
  concessionStepIdr: number;
  selfDeliveryBonusIdr: number;
  qualityCriteria: string;
  reservationTtlMinutes: number;
}): Promise<DashboardSummary> {
  await ensureDemoSeeded();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const latestRes = await client.query(
      'SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM purchase_policies WHERE requirement_id = $1',
      [DEMO_REQ_ID]
    );
    const nextVersion = Number(latestRes.rows[0].max_ver) + 1;

    await client.query(
      'UPDATE purchase_policies SET is_active = FALSE WHERE requirement_id = $1 AND is_active = TRUE',
      [DEMO_REQ_ID]
    );

    const suggested = calculateSuggestedMaxPrice({
      estimatedSellingPriceIdr: input.estimatedSellingPriceIdr,
      handlingCostIdr: input.handlingCostIdr,
      transportCostIdr: input.transportCostIdr,
      shrinkagePercent: input.shrinkagePercent,
      targetMarginIdr: input.targetMarginIdr,
    });

    await client.query(
      `INSERT INTO purchase_policies
        (requirement_id, version, initial_price_idr, max_price_idr, concession_step_idr, self_delivery_bonus_idr,
         handling_cost_idr, transport_cost_idr, shrinkage_reserve_idr, target_margin_idr,
         estimated_selling_price_idr, shrinkage_percent, quality_criteria, reservation_ttl_minutes,
         is_active, activated_by, activated_at)
       VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, TRUE, $15, NOW())`,
      [
        DEMO_REQ_ID,
        nextVersion,
        input.initialPriceIdr,
        input.maxPriceIdr,
        input.concessionStepIdr,
        input.selfDeliveryBonusIdr,
        input.handlingCostIdr,
        input.transportCostIdr,
        suggested.shrinkageReserveIdr,
        input.targetMarginIdr,
        input.estimatedSellingPriceIdr,
        input.shrinkagePercent,
        input.qualityCriteria,
        input.reservationTtlMinutes,
        DEMO_USER_ID,
      ]
    );

    await client.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
       VALUES ($1, 'OPERATOR', 'Operator (DEMO)', 'POLICY_ACTIVATED', 'purchase_requirement', $2, $3, $4::jsonb)`,
      [
        DEMO_ORG_ID,
        DEMO_REQ_ID,
        nextVersion,
        JSON.stringify({
          detail: `Mengaktifkan kebijakan versi ${nextVersion}: harga awal Rp ${input.initialPriceIdr.toLocaleString('id-ID')}/kg, batas maksimum Rp ${input.maxPriceIdr.toLocaleString('id-ID')}/kg (usulan rumus Rp ${suggested.suggestedMaxPriceIdr.toLocaleString('id-ID')}/kg).`,
        }),
      ]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return getDashboardSummary();
}

export async function upsertCallSession(callSid: string, stateValue = 'ACTIVE'): Promise<string> {
  await ensureDemoSeeded();
  const res = await pool.query<{ id: string }>(
    `INSERT INTO call_sessions (call_sid, organization_id, state)
     VALUES ($1, $2, $3)
     ON CONFLICT (call_sid) DO UPDATE SET state = EXCLUDED.state
     RETURNING id`,
    [callSid, DEMO_ORG_ID, stateValue]
  );
  return res.rows[0]!.id;
}

export async function endCallSession(callSid: string, stateValue = 'COMPLETED'): Promise<void> {
  await pool.query(
    `UPDATE call_sessions SET state = $2, ended_at = NOW() WHERE call_sid = $1`,
    [callSid, stateValue]
  );
}

export async function getMarketReferenceForAgent(marketLevel = 'WHOLESALE') {
  const summary = await getDashboardSummary();
  return {
    commodity: summary.requirement.commodityName,
    source: summary.marketReference.source,
    observedDate: summary.marketReference.observedDate,
    region: summary.marketReference.region,
    marketLevel,
    priceIdrPerKg: summary.marketReference.priceIdr,
    validationStatus: summary.marketReference.validationStatus,
    isStale: summary.marketReference.isStale,
    disclaimer: summary.marketReference.note,
  };
}

export async function getPurchaseRequirementsForAgent() {
  const summary = await getDashboardSummary();
  return {
    requirementId: summary.requirement.id,
    commodityName: summary.requirement.commodityName,
    periodLabel: summary.requirement.periodLabel,
    status: summary.requirement.status,
    remainingCapacityKg: summary.requirement.remainingKg,
    qualityCriteria: summary.activePolicy.qualityCriteria,
    policyVersion: summary.activePolicy.version,
  };
}

export async function checkDeliveryTermsForAgent(input: {
  location: string;
  readyDate: string;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
}) {
  const summary = await getDashboardSummary();
  return {
    available: true,
    transportMode: input.transportMode,
    location: input.location,
    readyDate: input.readyDate,
    selfDeliveryBonusIdrPerKg:
      input.transportMode === 'SELF_DELIVERY' ? summary.activePolicy.selfDeliveryBonusIdr : 0,
    note:
      input.transportMode === 'SELF_DELIVERY'
        ? 'Pengantaran langsung ke gudang pengepul mendapat tambahan harga sesuai kebijakan aktif.'
        : 'Penjemputan tersedia sesuai jadwal pengepul dan verifikasi lokasi operator.',
  };
}

export async function calculateOfferForAgent(input: {
  draftId?: string;
  quantityKg: number;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
  farmerRequestedPriceIdr?: number;
  negotiationRound?: number;
}) {
  await ensureDemoSeeded();
  const summary = await getDashboardSummary();

  const polRes = await pool.query<{ id: string; quote_ttl_minutes: number }>(
    `SELECT id, quote_ttl_minutes
     FROM purchase_policies
     WHERE requirement_id = $1 AND is_active = TRUE
     ORDER BY version DESC
     LIMIT 1`,
    [DEMO_REQ_ID]
  );
  const polRow = polRes.rows[0]!;

  const decision = evaluateOffer({
    policy: {
      policyVersion: summary.activePolicy.version,
      initialPriceIdr: summary.activePolicy.initialPriceIdr,
      maxPriceIdr: summary.activePolicy.maxPriceIdr,
      concessionStepIdr: summary.activePolicy.concessionStepIdr,
      selfDeliveryBonusIdr: summary.activePolicy.selfDeliveryBonusIdr,
    },
    quantityKg: input.quantityKg,
    remainingCapacityKg: summary.requirement.remainingKg,
    remainingBudgetIdr: summary.requirement.remainingBudgetIdr,
    transportMode: input.transportMode,
    farmerRequestedPriceIdr: input.farmerRequestedPriceIdr,
    negotiationRound: input.negotiationRound,
  });

  const draftId =
    input.draftId && /^[0-9a-f-]{36}$/i.test(input.draftId)
      ? input.draftId
      : crypto.randomUUID();
  const expiresAt = new Date(Date.now() + polRow.quote_ttl_minutes * 60 * 1000);
  const termsSummary = `Mutu: ${summary.activePolicy.qualityCriteria}. Pengiriman: ${input.transportMode}.`;

  const quoteRes = await pool.query<{ id: string }>(
    `INSERT INTO quotes
      (draft_id, policy_id, policy_version, price_per_kg_idr, quantity_kg, transport_mode, terms_summary, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      draftId,
      polRow.id,
      summary.activePolicy.version,
      decision.offeredPricePerKgIdr,
      input.quantityKg,
      input.transportMode,
      termsSummary,
      expiresAt.toISOString(),
    ]
  );

  return {
    quoteId: quoteRes.rows[0]!.id,
    draftId,
    expiresAtUtc: expiresAt.toISOString(),
    qualityCriteria: summary.activePolicy.qualityCriteria,
    decision,
  };
}

async function resolveOrCreateFarmer(
  client: PoolClient,
  farmerName: string,
  contact: string,
  location: string
): Promise<string> {
  const hash = crypto.createHash('sha256').update(contact.trim().toLowerCase()).digest('hex');
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM farmers WHERE organization_id = $1 AND contact_hash = $2 LIMIT 1`,
    [DEMO_ORG_ID, hash]
  );
  if (existing.rowCount && existing.rows[0]) {
    return existing.rows[0].id;
  }

  const trimmed = contact.trim();
  const masked =
    trimmed.length > 6
      ? `${trimmed.slice(0, 4)}****${trimmed.slice(-3)}`
      : 'kontak-tersamarkan';

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO farmers (organization_id, name, contact_masked, contact_hash, location, verification_status)
     VALUES ($1, $2, $3, $4, $5, 'UNVERIFIED')
     RETURNING id`,
    [DEMO_ORG_ID, farmerName.trim() || 'Petani Penelepon', masked, hash, location || 'Wilayah Contoh']
  );
  return inserted.rows[0]!.id;
}

export async function saveOfferDraftForAgent(input: {
  farmerName: string;
  contact: string;
  location: string;
  quantityKg: number;
  pricePerKgIdr: number;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
  readyDate: string;
  quoteId?: string;
  callSessionId?: string;
  summary: string;
}) {
  await ensureDemoSeeded();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const farmerId = await resolveOrCreateFarmer(
      client,
      input.farmerName,
      input.contact,
      input.location
    );
    const idempotencyKey = `draft-${crypto.randomUUID()}`;
    const validQuoteId =
      input.quoteId && /^[0-9a-f-]{36}$/i.test(input.quoteId) ? input.quoteId : null;
    const validSessionId =
      input.callSessionId && /^[0-9a-f-]{36}$/i.test(input.callSessionId)
        ? input.callSessionId
        : null;

    const offerRes = await client.query<{ id: string }>(
      `INSERT INTO offers
        (organization_id, farmer_id, requirement_id, quote_id, call_session_id, status,
         quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'DRAFT', $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        DEMO_ORG_ID,
        farmerId,
        DEMO_REQ_ID,
        validQuoteId,
        validSessionId,
        input.quantityKg,
        Math.round(input.pricePerKgIdr),
        input.transportMode,
        input.readyDate,
        input.summary,
        idempotencyKey,
      ]
    );
    await client.query('COMMIT');
    return {
      draftId: offerRes.rows[0]!.id,
      status: 'DRAFT',
      note: 'Draft tersimpan, belum menjadi penawaran final sampai petani mengonfirmasi.',
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function requestApprovalForAgent(input: {
  farmerName: string;
  contact: string;
  location: string;
  quantityKg: number;
  requestedPricePerKgIdr: number;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
  readyDate: string;
  reason: string;
  callSessionId?: string;
  idempotencyKey: string;
}) {
  await ensureDemoSeeded();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM offers WHERE idempotency_key = $1 LIMIT 1`,
      [input.idempotencyKey]
    );
    if (existing.rowCount && existing.rows[0]) {
      await client.query('COMMIT');
      return {
        offerId: existing.rows[0].id,
        status: existing.rows[0].status,
        holdsCapacity: false,
      };
    }

    const farmerId = await resolveOrCreateFarmer(
      client,
      input.farmerName,
      input.contact,
      input.location
    );
    const validSessionId =
      input.callSessionId && /^[0-9a-f-]{36}$/i.test(input.callSessionId)
        ? input.callSessionId
        : null;

    const offerRes = await client.query<{ id: string }>(
      `INSERT INTO offers
        (organization_id, farmer_id, requirement_id, call_session_id, status,
         quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, exception_reason, idempotency_key)
       VALUES ($1, $2, $3, $4, 'EXCEPTION_REQUESTED', $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        DEMO_ORG_ID,
        farmerId,
        DEMO_REQ_ID,
        validSessionId,
        input.quantityKg,
        Math.round(input.requestedPricePerKgIdr),
        input.transportMode,
        input.readyDate,
        `Permintaan pengecualian harga dari ${input.farmerName}: ${input.quantityKg} kg Rp ${Math.round(input.requestedPricePerKgIdr).toLocaleString('id-ID')}/kg.`,
        input.reason,
        input.idempotencyKey,
      ]
    );

    const polRes = await client.query<{ version: number }>(
      `SELECT version FROM purchase_policies WHERE requirement_id = $1 AND is_active = TRUE ORDER BY version DESC LIMIT 1`,
      [DEMO_REQ_ID]
    );
    const policyVersion = Number(polRes.rows[0]?.version ?? 1);

    await client.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
       VALUES ($1, 'AGENT', 'Voice AI Agent', 'EXCEPTION_REQUESTED', 'offer', $2, $3, $4::jsonb)`,
      [
        DEMO_ORG_ID,
        offerRes.rows[0]!.id,
        policyVersion,
        JSON.stringify({
          detail: `Pengecualian harga dicatat untuk ${input.farmerName}: ${input.quantityKg} kg Rp ${Math.round(input.requestedPricePerKgIdr).toLocaleString('id-ID')}/kg (${input.reason}).`,
        }),
      ]
    );

    await client.query('COMMIT');
    return {
      offerId: offerRes.rows[0]!.id,
      status: 'EXCEPTION_REQUESTED',
      holdsCapacity: false,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function confirmOfferForAgent(input: {
  farmerName: string;
  contact: string;
  location: string;
  quantityKg: number;
  pricePerKgIdr: number;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
  readyDate: string;
  quoteId?: string;
  callSessionId?: string;
  confirmationTranscript: string;
  idempotencyKey: string;
}) {
  await ensureDemoSeeded();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Idempotency check (FR-09)
    const dupRes = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM offers WHERE idempotency_key = $1 LIMIT 1`,
      [input.idempotencyKey]
    );
    if (dupRes.rowCount && dupRes.rows[0]) {
      const resv = await client.query<{ expires_at: string }>(
        `SELECT expires_at FROM capacity_reservations WHERE offer_id = $1 LIMIT 1`,
        [dupRes.rows[0].id]
      );
      await client.query('COMMIT');
      return {
        confirmed: true,
        deduplicated: true,
        offerId: dupRes.rows[0].id,
        status: dupRes.rows[0].status,
        reservationExpiryUtc: resv.rows[0]?.expires_at
          ? new Date(resv.rows[0].expires_at).toISOString()
          : null,
      };
    }

    // Lock purchase requirement row to prevent concurrent overbooking
    const reqLock = await client.query<{ target_kg: string; budget_idr: string }>(
      `SELECT target_kg, budget_idr FROM purchase_requirements WHERE id = $1 FOR UPDATE`,
      [DEMO_REQ_ID]
    );
    const reqRow = reqLock.rows[0]!;

    const polRes = await client.query<{
      version: number;
      max_price_idr: string;
      reservation_ttl_minutes: number;
    }>(
      `SELECT version, max_price_idr, reservation_ttl_minutes
       FROM purchase_policies
       WHERE requirement_id = $1 AND is_active = TRUE
       ORDER BY version DESC LIMIT 1`,
      [DEMO_REQ_ID]
    );
    const pol = polRes.rows[0]!;

    if (Math.round(input.pricePerKgIdr) > Number(pol.max_price_idr)) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Harga melampaui batas kebijakan aktif; harus diajukan sebagai permintaan pengecualian.',
      };
    }

    const capRes = await client.query<{ committed_kg: number; committed_idr: string }>(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('ALLOCATED', 'HELD') THEN quantity_kg ELSE 0 END), 0)::float8 AS committed_kg,
         COALESCE(SUM(CASE WHEN status IN ('ALLOCATED', 'HELD') THEN amount_idr ELSE 0 END), 0)::bigint AS committed_idr
       FROM capacity_reservations
       WHERE requirement_id = $1`,
      [DEMO_REQ_ID]
    );
    const committedKg = Number(capRes.rows[0]!.committed_kg);
    const committedIdr = Number(capRes.rows[0]!.committed_idr);
    const amountIdr = Math.round(input.quantityKg * input.pricePerKgIdr);

    if (committedKg + input.quantityKg > Number(reqRow.target_kg)) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: `Sisa kapasitas hanya ${Math.max(0, Number(reqRow.target_kg) - committedKg)} kg.`,
      };
    }
    if (committedIdr + amountIdr > Number(reqRow.budget_idr)) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Sisa anggaran tidak mencukupi untuk penawaran ini.',
      };
    }

    const farmerId = await resolveOrCreateFarmer(
      client,
      input.farmerName,
      input.contact,
      input.location
    );
    const validQuoteId =
      input.quoteId && /^[0-9a-f-]{36}$/i.test(input.quoteId) ? input.quoteId : null;
    const validSessionId =
      input.callSessionId && /^[0-9a-f-]{36}$/i.test(input.callSessionId)
        ? input.callSessionId
        : null;

    const summaryText = `Penawaran terkonfirmasi dari ${input.farmerName}: ${input.quantityKg} kg Rp ${Math.round(input.pricePerKgIdr).toLocaleString('id-ID')}/kg (${input.transportMode}). Konfirmasi: "${input.confirmationTranscript}".`;

    const offerRes = await client.query<{ id: string }>(
      `INSERT INTO offers
        (organization_id, farmer_id, requirement_id, quote_id, call_session_id, status,
         quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'PENDING_APPROVAL', $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        DEMO_ORG_ID,
        farmerId,
        DEMO_REQ_ID,
        validQuoteId,
        validSessionId,
        input.quantityKg,
        Math.round(input.pricePerKgIdr),
        input.transportMode,
        input.readyDate,
        summaryText,
        input.idempotencyKey,
      ]
    );
    const offerId = offerRes.rows[0]!.id;
    const expiresAt = new Date(Date.now() + Number(pol.reservation_ttl_minutes) * 60 * 1000);

    await client.query(
      `INSERT INTO capacity_reservations (offer_id, requirement_id, quantity_kg, amount_idr, expires_at, status)
       VALUES ($1, $2, $3, $4, $5, 'HELD')`,
      [offerId, DEMO_REQ_ID, input.quantityKg, amountIdr, expiresAt.toISOString()]
    );

    await client.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
       VALUES ($1, 'AGENT', 'Voice AI Agent', 'OFFER_CONFIRMED_BY_FARMER', 'offer', $2, $3, $4::jsonb)`,
      [
        DEMO_ORG_ID,
        offerId,
        Number(pol.version),
        JSON.stringify({
          detail: `Petani ${input.farmerName} mengonfirmasi ${input.quantityKg} kg Rp ${Math.round(input.pricePerKgIdr).toLocaleString('id-ID')}/kg. Menunggu persetujuan operator.`,
        }),
      ]
    );

    await client.query('COMMIT');
    return {
      confirmed: true,
      deduplicated: false,
      offerId,
      status: 'PENDING_APPROVAL',
      reservationExpiryUtc: expiresAt.toISOString(),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function saveValidatedObservation(
  source: string,
  sourceUrl: string,
  observedDate: string,
  sourceCommodityName: string,
  marketLevel: MarketLevel,
  priceIdr: number,
  importRunId: string,
  actorType: 'SYSTEM' | 'OPERATOR',
  actorId: string
) {
  const prevRes = await pool.query<{ price_idr: string }>(
    `SELECT price_idr FROM market_observations
     WHERE commodity_code = $1 AND region_code = 'ID-DEMO-01' AND validation_status IN ('VALID', 'DEMO')
     ORDER BY CASE WHEN validation_status = 'VALID' THEN 0 ELSE 1 END, observed_date DESC, fetched_at DESC
     LIMIT 1`,
    [COMMODITY_CODE]
  );
  const prevPrice = prevRes.rows[0] ? Number(prevRes.rows[0].price_idr) : undefined;

  const validated = validateObservation(
    {
      source,
      sourceUrl,
      observedDate,
      commodityCode: COMMODITY_CODE,
      sourceCommodityName,
      regionCode: 'ID-DEMO-01',
      marketLevel,
      unit: 'kg',
      priceIdr,
    },
    prevPrice
  );

  await pool.query(
    `INSERT INTO market_observations
      (source, source_url, observed_date, fetched_at, commodity_code, source_commodity_name,
       region_code, market_level, unit, price_idr, validation_status, import_run_id)
     VALUES ($1, $2, $3, NOW(), $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (source, observed_date, commodity_code, region_code, market_level, unit)
     DO UPDATE SET
       price_idr = EXCLUDED.price_idr,
       validation_status = EXCLUDED.validation_status,
       fetched_at = NOW(),
       import_run_id = EXCLUDED.import_run_id`,
    [
      validated.source,
      validated.sourceUrl,
      validated.observedDate,
      validated.commodityCode,
      validated.sourceCommodityName,
      validated.regionCode,
      validated.marketLevel,
      validated.unit,
      validated.priceIdr,
      validated.validationStatus,
      importRunId,
    ]
  );

  await pool.query(
    `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, payload)
     VALUES ($1, $2, $3, 'MARKET_OBSERVATION_IMPORTED', 'import_run', $4, $5::jsonb)`,
    [
      DEMO_ORG_ID,
      actorType,
      actorId,
      importRunId,
      JSON.stringify({
        detail: `Observasi ${validated.sourceCommodityName} Rp ${validated.priceIdr.toLocaleString('id-ID')}/kg (${validated.observedDate}, ${validated.marketLevel}) dari ${validated.source} berstatus ${validated.validationStatus}.${validated.validationReason ? ' ' + validated.validationReason : ''}`,
      }),
    ]
  );

  return validated;
}

export async function runMarketScrapeSync(input: {
  url: string;
  sourceName: string;
  marketLevel: MarketLevel;
}) {
  await ensureDemoSeeded();
  const runRes = await pool.query<{ id: string }>(
    `INSERT INTO import_runs (source, status, row_count) VALUES ($1, 'RUNNING', 0) RETURNING id`,
    [input.sourceName]
  );
  const runId = runRes.rows[0]!.id;

  try {
    const parsed = await scrapePublicPriceUrl({
      url: input.url,
      sourceName: input.sourceName,
      regionCode: 'ID-DEMO-01',
      marketLevel: input.marketLevel,
    });

    const validated = await saveValidatedObservation(
      parsed.source,
      parsed.sourceUrl,
      parsed.observedDate,
      parsed.sourceCommodityName,
      parsed.marketLevel,
      parsed.priceIdr,
      runId,
      'SYSTEM',
      'Web Scraper Importer'
    );

    const runStatus = validated.validationStatus === 'VALID' ? 'SUCCESS' : 'PARTIAL';
    await pool.query(
      `UPDATE import_runs SET status = $2, row_count = 1, error_summary = $3, finished_at = NOW() WHERE id = $1`,
      [runId, runStatus, validated.validationReason ?? null]
    );

    return {
      ok: true,
      importRunId: runId,
      validated,
      summary: await getDashboardSummary(),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mengambil data dari sumber web.';
    await pool.query(
      `UPDATE import_runs SET status = 'FAILED', row_count = 0, error_summary = $2, finished_at = NOW() WHERE id = $1`,
      [runId, message.slice(0, 400)]
    );
    return {
      ok: false,
      importRunId: runId,
      error: `${message} Observasi valid terakhir tetap dipertahankan.`,
      summary: await getDashboardSummary(),
    };
  }
}

export async function importManualMarketObservation(input: {
  sourceName: string;
  sourceUrl: string;
  observedDate: string;
  marketLevel: MarketLevel;
  priceIdr: number;
}) {
  await ensureDemoSeeded();
  const runRes = await pool.query<{ id: string }>(
    `INSERT INTO import_runs (source, status, row_count) VALUES ($1, 'RUNNING', 0) RETURNING id`,
    [`Manual: ${input.sourceName}`]
  );
  const runId = runRes.rows[0]!.id;

  const validated = await saveValidatedObservation(
    input.sourceName,
    input.sourceUrl,
    input.observedDate,
    'Cabai Merah Keriting',
    input.marketLevel,
    input.priceIdr,
    runId,
    'OPERATOR',
    'Operator (DEMO)'
  );

  const runStatus = validated.validationStatus === 'VALID' ? 'SUCCESS' : 'PARTIAL';
  await pool.query(
    `UPDATE import_runs SET status = $2, row_count = 1, error_summary = $3, finished_at = NOW() WHERE id = $1`,
    [runId, runStatus, validated.validationReason ?? null]
  );

  return {
    importRunId: runId,
    validated,
    summary: await getDashboardSummary(),
  };
}
