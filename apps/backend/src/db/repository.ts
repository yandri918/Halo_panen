import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { calculateSuggestedMaxPrice, evaluateOffer } from '../domain/pricing-engine.js';
import {
  computeFreshnessStatus,
  type FreshnessStatus,
  type MarketLevel,
  scrapeAllPublicPrices,
  SUPPORTED_COMMODITIES,
  validateObservation,
} from '../market/importer.js';
import { pool } from './pool.js';

export type OfferStatus =
  | 'PENDING_APPROVAL'
  | 'EXCEPTION_REQUESTED'
  | 'ACCEPTED_CONDITIONAL'
  | 'REJECTED';

export interface CommoditySummaryItem {
  code: string;
  name: string;
  requirementId: string;
  targetKg: number;
  approvedKg: number;
  heldKg: number;
  remainingKg: number;
  initialPriceIdr: number;
  selfDeliveryBonusIdr: number;
  qualityCriteria: string;
  marketPriceIdr: number;
  observedDate: string;
  marketLevel: string;
  source: string;
  validationStatus: string;
}

export interface DashboardSummary {
  isDemoData: boolean;
  twilioPhoneNumber: string;
  selectedCommodityCode: string;
  organization: {
    name: string;
    regionCode: string;
    timezone: string;
  };
  commodities: CommoditySummaryItem[];
  requirement: {
    id: string;
    commodityCode: string;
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
    freshnessStatus: FreshnessStatus;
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
    commodityCode: string;
    commodityName: string;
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
const DEMO_FARMER_1 = '55555555-5555-4555-8555-555555555501';
const DEMO_FARMER_2 = '55555555-5555-4555-8555-555555555502';
const DEMO_FARMER_3 = '55555555-5555-4555-8555-555555555503';
const DEMO_OFFER_1 = '66666666-6666-4666-8666-666666666601';
const DEMO_OFFER_2 = '66666666-6666-4666-8666-666666666602';
const DEMO_OFFER_3 = '66666666-6666-4666-8666-666666666603';

interface CommoditySeedConfig {
  code: string;
  reqId: string;
  policyId: string;
  targetKg: number;
  budgetIdr: number;
  estSellIdr: number;
  handlingIdr: number;
  transportIdr: number;
  shrinkagePct: number;
  marginIdr: number;
  initialPriceIdr: number;
  maxPriceIdr: number;
  concessionStepIdr: number;
  selfDeliveryBonusIdr: number;
  fallbackMarketIdr: number;
  qualityCriteria: string;
}

const COMMODITY_SEEDS: CommoditySeedConfig[] = [
  {
    code: 'CABAI_MERAH_KERITING',
    reqId: '33333333-3333-4333-8333-333333333333',
    policyId: '44444444-4444-4444-8444-444444444444',
    targetKg: 500,
    budgetIdr: 20_000_000,
    estSellIdr: 48000,
    handlingIdr: 1500,
    transportIdr: 2000,
    shrinkagePct: 5,
    marginIdr: 2000,
    initialPriceIdr: 36000,
    maxPriceIdr: 40000,
    concessionStepIdr: 1000,
    selfDeliveryBonusIdr: 1500,
    fallbackMarketIdr: 53037,
    qualityCriteria: 'Segar, kering permukaan, tidak busuk, petikan pagi atau sore',
  },
  {
    code: 'CABAI_RAWIT_MERAH',
    reqId: '33333333-3333-4333-8333-333333333302',
    policyId: '44444444-4444-4444-8444-444444444402',
    targetKg: 300,
    budgetIdr: 18_000_000,
    estSellIdr: 68000,
    handlingIdr: 1500,
    transportIdr: 2000,
    shrinkagePct: 5,
    marginIdr: 2500,
    initialPriceIdr: 54000,
    maxPriceIdr: 58500,
    concessionStepIdr: 1000,
    selfDeliveryBonusIdr: 1500,
    fallbackMarketIdr: 70457,
    qualityCriteria: 'Merah merata, tangkai utuh, tidak basah atau busuk',
  },
  {
    code: 'BAWANG_MERAH',
    reqId: '33333333-3333-4333-8333-333333333303',
    policyId: '44444444-4444-4444-8444-444444444403',
    targetKg: 600,
    budgetIdr: 16_000_000,
    estSellIdr: 30000,
    handlingIdr: 1000,
    transportIdr: 1500,
    shrinkagePct: 4,
    marginIdr: 1500,
    initialPriceIdr: 22000,
    maxPriceIdr: 24500,
    concessionStepIdr: 500,
    selfDeliveryBonusIdr: 1000,
    fallbackMarketIdr: 30387,
    qualityCriteria: 'Umbi padat, kulit kering (rosol), tidak bertunas atau busuk',
  },
  {
    code: 'TOMAT',
    reqId: '33333333-3333-4333-8333-333333333304',
    policyId: '44444444-4444-4444-8444-444444444404',
    targetKg: 800,
    budgetIdr: 8_000_000,
    estSellIdr: 11500,
    handlingIdr: 500,
    transportIdr: 1000,
    shrinkagePct: 6,
    marginIdr: 1000,
    initialPriceIdr: 7000,
    maxPriceIdr: 8500,
    concessionStepIdr: 500,
    selfDeliveryBonusIdr: 500,
    fallbackMarketIdr: 11683,
    qualityCriteria: 'Matang 70 sampai 80 persen, kulit mulus, tidak pecah atau lembek',
  },
  {
    code: 'KENTANG',
    reqId: '33333333-3333-4333-8333-333333333305',
    policyId: '44444444-4444-4444-8444-444444444405',
    targetKg: 1000,
    budgetIdr: 14_000_000,
    estSellIdr: 16000,
    handlingIdr: 500,
    transportIdr: 1000,
    shrinkagePct: 3,
    marginIdr: 1000,
    initialPriceIdr: 11500,
    maxPriceIdr: 13000,
    concessionStepIdr: 500,
    selfDeliveryBonusIdr: 500,
    fallbackMarketIdr: 15951,
    qualityCriteria: 'Grade AB, bersih dari tanah basah, tidak hijau atau berlubang',
  },
  {
    code: 'WORTEL',
    reqId: '33333333-3333-4333-8333-333333333306',
    policyId: '44444444-4444-4444-8444-444444444406',
    targetKg: 700,
    budgetIdr: 9_500_000,
    estSellIdr: 15500,
    handlingIdr: 500,
    transportIdr: 1000,
    shrinkagePct: 4,
    marginIdr: 1000,
    initialPriceIdr: 10500,
    maxPriceIdr: 12000,
    concessionStepIdr: 500,
    selfDeliveryBonusIdr: 500,
    fallbackMarketIdr: 15598,
    qualityCriteria: 'Segar, lurus, warna oranye cerah, tidak patah atau bercabang',
  },
  {
    code: 'KOL_KUBIS',
    reqId: '33333333-3333-4333-8333-333333333307',
    policyId: '44444444-4444-4444-8444-444444444407',
    targetKg: 900,
    budgetIdr: 9_000_000,
    estSellIdr: 12500,
    handlingIdr: 500,
    transportIdr: 1000,
    shrinkagePct: 5,
    marginIdr: 1000,
    initialPriceIdr: 8000,
    maxPriceIdr: 9500,
    concessionStepIdr: 500,
    selfDeliveryBonusIdr: 500,
    fallbackMarketIdr: 12786,
    qualityCriteria: 'Krop padat, daun luar bersih, bebas ulat dan busuk basah',
  },
  {
    code: 'BUNCIS',
    reqId: '33333333-3333-4333-8333-333333333308',
    policyId: '44444444-4444-4444-8444-444444444408',
    targetKg: 400,
    budgetIdr: 6_000_000,
    estSellIdr: 17500,
    handlingIdr: 700,
    transportIdr: 1000,
    shrinkagePct: 5,
    marginIdr: 1200,
    initialPriceIdr: 12000,
    maxPriceIdr: 13500,
    concessionStepIdr: 500,
    selfDeliveryBonusIdr: 500,
    fallbackMarketIdr: 17632,
    qualityCriteria: 'Muda, renyah, polong hijau seragam, tidak tua atau berbintik',
  },
];

const DEFAULT_COMMODITY_CODE = 'CABAI_MERAH_KERITING';

export function resolveCommodityCode(raw?: string): string {
  if (!raw || !raw.trim()) return DEFAULT_COMMODITY_CODE;
  const cleaned = raw.trim().toUpperCase().replace(/[\s/-]+/g, '_');
  const exact = SUPPORTED_COMMODITIES.find((c) => c.code === cleaned);
  if (exact) return exact.code;
  const byPattern = SUPPORTED_COMMODITIES.find(
    (c) => c.pattern.test(raw) || c.aliases.some((a) => raw.toLowerCase().includes(a))
  );
  return byPattern?.code ?? DEFAULT_COMMODITY_CODE;
}

function getSeedConfig(commodityCode: string): CommoditySeedConfig {
  return (
    COMMODITY_SEEDS.find((s) => s.code === commodityCode) ?? COMMODITY_SEEDS[0]!
  );
}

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

  for (const def of SUPPORTED_COMMODITIES) {
    await client.query(
      `INSERT INTO commodities (code, standard_name, aliases, base_unit)
       VALUES ($1, $2, $3::jsonb, 'kg')
       ON CONFLICT (code) DO NOTHING`,
      [def.code, def.standardName, JSON.stringify(def.aliases)]
    );
  }

  for (const seed of COMMODITY_SEEDS) {
    const def = SUPPORTED_COMMODITIES.find((c) => c.code === seed.code)!;
    const shrinkageReserve = Math.ceil((seed.estSellIdr * seed.shrinkagePct) / 100);

    await client.query(
      `INSERT INTO market_observations
        (source, source_url, observed_date, commodity_code, source_commodity_name, region_code, market_level, unit, price_idr, validation_status)
       VALUES
        ('Dataset Awal (Menunggu Web Scraping)', 'https://siskaperbapo.jatimprov.go.id/', '2026-12-13', $1, $2, 'ID-DEMO-01', 'RETAIL', 'kg', $3, 'DEMO')
       ON CONFLICT (source, observed_date, commodity_code, region_code, market_level, unit) DO NOTHING`,
      [seed.code, def.standardName, seed.fallbackMarketIdr]
    );

    await client.query(
      `INSERT INTO purchase_requirements (id, organization_id, commodity_code, period_start, period_end, target_kg, budget_idr, status)
       VALUES ($1, $2, $3, '2026-12-12', '2026-12-14', $4, $5, 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
      [seed.reqId, DEMO_ORG_ID, seed.code, seed.targetKg, seed.budgetIdr]
    );

    await client.query(
      `INSERT INTO purchase_policies
        (id, requirement_id, version, initial_price_idr, max_price_idr, concession_step_idr, self_delivery_bonus_idr,
         handling_cost_idr, transport_cost_idr, shrinkage_reserve_idr, target_margin_idr, estimated_selling_price_idr,
         shrinkage_percent, quality_criteria, reservation_ttl_minutes, is_active, activated_by, activated_at)
       VALUES
        ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 30, TRUE, $14, '2026-12-12T00:00:00Z')
       ON CONFLICT (id) DO NOTHING`,
      [
        seed.policyId,
        seed.reqId,
        seed.initialPriceIdr,
        seed.maxPriceIdr,
        seed.concessionStepIdr,
        seed.selfDeliveryBonusIdr,
        seed.handlingIdr,
        seed.transportIdr,
        shrinkageReserve,
        seed.marginIdr,
        seed.estSellIdr,
        seed.shrinkagePct,
        seed.qualityCriteria,
        DEMO_USER_ID,
      ]
    );
  }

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

  const defaultReqId = COMMODITY_SEEDS[0]!.reqId;
  await client.query(
    `INSERT INTO offers
      (id, organization_id, farmer_id, requirement_id, status, quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
     VALUES
      ($1, $2, $3, $4, 'PENDING_APPROVAL', 100.000, 37500, 'SELF_DELIVERY', '2026-12-13',
       'Petani menawarkan 1 kuintal (100 kg), antar sendiri besok pagi. Sudah konfirmasi lewat telepon.', 'demo-offer-1')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_OFFER_1, DEMO_ORG_ID, DEMO_FARMER_1, defaultReqId]
  );

  await client.query(
    `INSERT INTO offers
      (id, organization_id, farmer_id, requirement_id, status, quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, exception_reason, idempotency_key)
     VALUES
      ($1, $2, $3, $4, 'EXCEPTION_REQUESTED', 80.000, 42000, 'PICKUP', '2026-12-13',
       'Petani meminta Rp 42.000/kg untuk 80 kg dengan penjemputan. Melebihi batas kebijakan aktif sehingga tidak menahan kapasitas.',
       'Permintaan harga melebihi batas kebijakan versi 1.', 'demo-offer-2')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_OFFER_2, DEMO_ORG_ID, DEMO_FARMER_2, defaultReqId]
  );

  await client.query(
    `INSERT INTO offers
      (id, organization_id, farmer_id, requirement_id, status, quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
     VALUES
      ($1, $2, $3, $4, 'ACCEPTED_CONDITIONAL', 150.000, 37000, 'SELF_DELIVERY', '2026-12-12',
       'Disetujui bersyarat untuk 150 kg, menunggu pemeriksaan mutu dan timbang aktual saat barang tiba.', 'demo-offer-3')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_OFFER_3, DEMO_ORG_ID, DEMO_FARMER_3, defaultReqId]
  );

  await client.query(
    `INSERT INTO capacity_reservations (offer_id, requirement_id, quantity_kg, amount_idr, expires_at, status)
     VALUES
      ($1, $2, 100.000, 3750000, NOW() + INTERVAL '30 minutes', 'HELD'),
      ($3, $2, 150.000, 5550000, NOW() + INTERVAL '1 day', 'ALLOCATED')
     ON CONFLICT (offer_id) DO NOTHING`,
    [DEMO_OFFER_1, defaultReqId, DEMO_OFFER_3]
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
         '{"detail": "Kebijakan versi 1 diaktifkan untuk 8 komoditas sayuran aktif."}'::jsonb),
        ($1, 'OPERATOR', 'Operator (DEMO)', 'OFFER_ACCEPTED_CONDITIONAL', 'offer', $3, 1,
         '{"detail": "Menyetujui penawaran 150 kg dari Pak Hendra (DEMO) dengan syarat pemeriksaan mutu."}'::jsonb)`,
      [DEMO_ORG_ID, defaultReqId, DEMO_OFFER_3]
    );
  }
}

export async function ensureDemoSeeded(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Always ensure all 8 commodities and their requirements/policies exist (idempotent ON CONFLICT DO NOTHING)
    const countRes = await client.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM purchase_requirements WHERE organization_id = $1',
      [DEMO_ORG_ID]
    );
    if ((countRes.rows[0]?.cnt ?? 0) < COMMODITY_SEEDS.length) {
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
    await client.query('DELETE FROM audit_events WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query(
      `DELETE FROM capacity_reservations
       WHERE requirement_id IN (SELECT id FROM purchase_requirements WHERE organization_id = $1)`,
      [DEMO_ORG_ID]
    );
    await client.query('DELETE FROM offers WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query(
      `DELETE FROM quotes
       WHERE policy_id IN (
         SELECT pp.id FROM purchase_policies pp
         JOIN purchase_requirements pr ON pr.id = pp.requirement_id
         WHERE pr.organization_id = $1
       )`,
      [DEMO_ORG_ID]
    );
    await client.query('DELETE FROM call_sessions WHERE organization_id = $1', [DEMO_ORG_ID]);
    await client.query(
      `DELETE FROM purchase_policies
       WHERE requirement_id IN (SELECT id FROM purchase_requirements WHERE organization_id = $1)`,
      [DEMO_ORG_ID]
    );
    await client.query('DELETE FROM purchase_requirements WHERE organization_id = $1', [
      DEMO_ORG_ID,
    ]);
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

export async function releaseExpiredReservations(existingClient?: PoolClient): Promise<number> {
  const runner = existingClient ?? pool;
  const expiredRes = await runner.query<{
    offer_id: string;
    requirement_id: string;
    quantity_kg: number;
  }>(
    `UPDATE capacity_reservations
     SET status = 'EXPIRED', released_at = NOW()
     WHERE status = 'HELD' AND expires_at <= NOW()
     RETURNING offer_id, requirement_id, quantity_kg::float8 AS quantity_kg`
  );

  if (expiredRes.rowCount === 0) {
    return 0;
  }

  for (const row of expiredRes.rows) {
    await runner.query(
      `UPDATE offers
       SET status = 'EXPIRED', updated_at = NOW()
       WHERE id = $1 AND status = 'PENDING_APPROVAL'`,
      [row.offer_id]
    );
    await runner.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, payload)
       VALUES ($1, 'SYSTEM', 'Reservation Expiry', 'RESERVATION_EXPIRED', 'offer', $2, $3::jsonb)`,
      [
        DEMO_ORG_ID,
        row.offer_id,
        JSON.stringify({
          detail: `Reservasi ${row.quantity_kg} kg kedaluwarsa dan kapasitas telah dilepaskan otomatis.`,
        }),
      ]
    );
  }

  return expiredRes.rowCount ?? 0;
}

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function formatIndonesianPeriod(periodStart: string, periodEnd: string): string {
  const parseDate = (iso: string) => {
    const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const year = Number(match[1]);
    const monthIdx = Number(match[2]) - 1;
    const day = Number(match[3]);
    const monthName = INDONESIAN_MONTHS[monthIdx];
    if (!monthName || !Number.isFinite(day) || !Number.isFinite(year)) return null;
    return { day, monthIdx, monthName, year };
  };

  const s = parseDate(periodStart);
  const e = parseDate(periodEnd);
  if (!s || !e) {
    return `${periodStart} sampai ${periodEnd}`;
  }
  if (s.year === e.year && s.monthIdx === e.monthIdx && s.day === e.day) {
    return `${s.day} ${s.monthName} ${s.year}`;
  }
  if (s.year === e.year && s.monthIdx === e.monthIdx) {
    return `${s.day} sampai ${e.day} ${e.monthName} ${e.year}`;
  }
  if (s.year === e.year) {
    return `${s.day} ${s.monthName} sampai ${e.day} ${e.monthName} ${e.year}`;
  }
  return `${s.day} ${s.monthName} ${s.year} sampai ${e.day} ${e.monthName} ${e.year}`;
}

export async function getDashboardSummary(rawCommodityCode?: string): Promise<DashboardSummary> {
  await ensureDemoSeeded();
  await releaseExpiredReservations();
  const selectedCode = resolveCommodityCode(rawCommodityCode);
  const selectedSeed = getSeedConfig(selectedCode);

  const orgRes = await pool.query(
    'SELECT id, name, region_code, timezone, is_demo FROM organizations WHERE id = $1',
    [DEMO_ORG_ID]
  );
  const org = orgRes.rows[0];

  const allReqRes = await pool.query(
    `SELECT pr.id, pr.commodity_code, c.standard_name, pr.period_start::text AS period_start,
            pr.period_end::text AS period_end, pr.target_kg, pr.budget_idr, pr.status,
            pp.initial_price_idr, pp.self_delivery_bonus_idr, pp.quality_criteria,
            COALESCE(SUM(CASE WHEN cr.status = 'ALLOCATED' THEN cr.quantity_kg ELSE 0 END), 0)::float8 AS approved_kg,
            COALESCE(SUM(CASE WHEN cr.status = 'HELD' THEN cr.quantity_kg ELSE 0 END), 0)::float8 AS held_kg,
            COALESCE(SUM(CASE WHEN cr.status = 'ALLOCATED' THEN cr.amount_idr ELSE 0 END), 0)::bigint AS spent_idr,
            COALESCE(SUM(CASE WHEN cr.status = 'HELD' THEN cr.amount_idr ELSE 0 END), 0)::bigint AS held_budget_idr
     FROM purchase_requirements pr
     JOIN commodities c ON c.code = pr.commodity_code
     JOIN purchase_policies pp ON pp.requirement_id = pr.id AND pp.is_active = TRUE
     LEFT JOIN capacity_reservations cr ON cr.requirement_id = pr.id
     WHERE pr.organization_id = $1
     GROUP BY pr.id, pr.commodity_code, c.standard_name, pr.period_start, pr.period_end,
              pr.target_kg, pr.budget_idr, pr.status,
              pp.initial_price_idr, pp.self_delivery_bonus_idr, pp.quality_criteria`,
    [DEMO_ORG_ID]
  );

  const latestMarketByCode = new Map<
    string,
    {
      source: string;
      source_url: string;
      observed_date: string;
      fetched_at: string;
      market_level: 'PRODUCER' | 'WHOLESALE' | 'RETAIL';
      unit: string;
      price_idr: number;
      validation_status: string;
    }
  >();

  const marketAllRes = await pool.query(
    `SELECT DISTINCT ON (commodity_code)
            commodity_code, source, source_url, observed_date::text AS observed_date, fetched_at,
            market_level, unit, price_idr, validation_status
     FROM market_observations
     WHERE region_code = $1 AND validation_status IN ('VALID', 'DEMO')
     ORDER BY commodity_code,
              CASE WHEN validation_status = 'VALID' THEN 0 ELSE 1 END,
              observed_date DESC, fetched_at DESC`,
    [org.region_code]
  );

  for (const row of marketAllRes.rows) {
    latestMarketByCode.set(row.commodity_code, {
      source: row.source,
      source_url: row.source_url,
      observed_date: row.observed_date,
      fetched_at: row.fetched_at,
      market_level: row.market_level,
      unit: row.unit,
      price_idr: Number(row.price_idr),
      validation_status: row.validation_status,
    });
  }

  const commodities: CommoditySummaryItem[] = COMMODITY_SEEDS.map((seed) => {
    const reqRow = allReqRes.rows.find((r) => r.commodity_code === seed.code);
    const mkt = latestMarketByCode.get(seed.code);
    const targetKg = Number(reqRow?.target_kg ?? seed.targetKg);
    const approvedKg = Number(reqRow?.approved_kg ?? 0);
    const heldKg = Number(reqRow?.held_kg ?? 0);
    return {
      code: seed.code,
      name: reqRow?.standard_name ?? seed.code,
      requirementId: reqRow?.id ?? seed.reqId,
      targetKg,
      approvedKg,
      heldKg,
      remainingKg: Math.max(0, targetKg - approvedKg - heldKg),
      initialPriceIdr: Number(reqRow?.initial_price_idr ?? seed.initialPriceIdr),
      selfDeliveryBonusIdr: Number(reqRow?.self_delivery_bonus_idr ?? seed.selfDeliveryBonusIdr),
      qualityCriteria: reqRow?.quality_criteria ?? seed.qualityCriteria,
      marketPriceIdr: mkt?.price_idr ?? seed.fallbackMarketIdr,
      observedDate: mkt?.observed_date ?? '2026-12-13',
      marketLevel: mkt?.market_level ?? 'RETAIL',
      source: mkt?.source ?? 'Dataset Awal',
      validationStatus: mkt?.validation_status ?? 'DEMO',
    };
  });

  const activeReqRow = allReqRes.rows.find((r) => r.commodity_code === selectedCode)!;
  const targetKg = Number(activeReqRow.target_kg);
  const approvedKg = Number(activeReqRow.approved_kg);
  const heldKg = Number(activeReqRow.held_kg);
  const budgetIdr = Number(activeReqRow.budget_idr);
  const spentIdr = Number(activeReqRow.spent_idr);
  const heldBudgetIdr = Number(activeReqRow.held_budget_idr);

  const policyRes = await pool.query(
    `SELECT version, initial_price_idr, max_price_idr, concession_step_idr, self_delivery_bonus_idr,
            handling_cost_idr, transport_cost_idr, target_margin_idr, estimated_selling_price_idr,
            shrinkage_percent, quality_criteria, reservation_ttl_minutes, activated_at
     FROM purchase_policies
     WHERE requirement_id = $1 AND is_active = TRUE
     ORDER BY version DESC
     LIMIT 1`,
    [selectedSeed.reqId]
  );
  const pol = policyRes.rows[0];

  const mkt = latestMarketByCode.get(selectedCode)!;
  const staleHours = Number(process.env.PRICE_STALE_HOURS ?? 48);
  const freshnessStatus: FreshnessStatus = computeFreshnessStatus(mkt.observed_date, staleHours);
  const isStale = freshnessStatus === 'STALE' && mkt.validation_status !== 'DEMO';

  const offersRes = await pool.query(
    `SELECT o.id, pr.commodity_code, c.standard_name AS commodity_name,
            f.name AS farmer_name, f.location, o.quantity_kg::float8 AS quantity_kg,
            o.price_per_kg_idr, o.transport_mode, o.status, o.ready_date::text AS ready_date,
            o.quality_notes, o.exception_reason,
            COALESCE(q.policy_version, 1)::int AS policy_version
     FROM offers o
     JOIN farmers f ON f.id = o.farmer_id
     JOIN purchase_requirements pr ON pr.id = o.requirement_id
     JOIN commodities c ON c.code = pr.commodity_code
     LEFT JOIN quotes q ON q.id = o.quote_id
     WHERE o.organization_id = $1 AND o.status <> 'DRAFT'
     ORDER BY o.created_at DESC`,
    [DEMO_ORG_ID]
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
    twilioPhoneNumber:
      process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_VOICE_NUMBER || '+16067157217',
    selectedCommodityCode: selectedCode,
    organization: {
      name: org.name,
      regionCode: org.region_code,
      timezone: org.timezone,
    },
    commodities,
    requirement: {
      id: activeReqRow.id,
      commodityCode: selectedCode,
      commodityName: activeReqRow.standard_name,
      periodLabel: formatIndonesianPeriod(activeReqRow.period_start, activeReqRow.period_end),
      targetKg,
      approvedKg,
      heldKg,
      remainingKg: Math.max(0, targetKg - approvedKg - heldKg),
      budgetIdr,
      spentIdr,
      heldBudgetIdr,
      remainingBudgetIdr: Math.max(0, budgetIdr - spentIdr - heldBudgetIdr),
      status: activeReqRow.status,
    },
    marketReference: {
      source: mkt.source,
      sourceUrl: mkt.source_url,
      observedDate: mkt.observed_date ?? 'UNKNOWN',
      fetchedAtUtc: new Date(mkt.fetched_at).toISOString(),
      freshnessStatus,
      region: mkt.source.toLowerCase().includes('siskaperbapo')
        ? 'Jawa Timur (Rata-rata Provinsi)'
        : 'Wilayah Contoh',
      marketLevel: mkt.market_level,
      priceIdr: Number(mkt.price_idr),
      unit: mkt.unit,
      validationStatus: mkt.validation_status,
      isStale,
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
      commodityCode: row.commodity_code,
      commodityName: row.commodity_name,
      farmerName: row.farmer_name,
      location: row.location ?? 'Wilayah Contoh',
      quantityKg: Number(row.quantity_kg),
      pricePerKgIdr: Number(row.price_per_kg_idr),
      transportMode: row.transport_mode,
      status: row.status,
      readyDate: row.ready_date,
      policyVersion: Number(row.policy_version ?? 1),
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
  let commodityCode = DEFAULT_COMMODITY_CODE;
  let committed = false;

  try {
    await client.query('BEGIN');

    const offerLookup = await client.query<{
      id: string;
      requirement_id: string;
      commodity_code: string;
      status: string;
      quantity_kg: number;
      price_per_kg_idr: string;
      farmer_name: string;
    }>(
      `SELECT o.id, o.requirement_id, pr.commodity_code, o.status,
              o.quantity_kg::float8 AS quantity_kg, o.price_per_kg_idr, f.name AS farmer_name
       FROM offers o
       JOIN farmers f ON f.id = o.farmer_id
       JOIN purchase_requirements pr ON pr.id = o.requirement_id
       WHERE o.id = $1 AND o.organization_id = $2
       FOR UPDATE OF o`,
      [offerId, DEMO_ORG_ID]
    );
    if (offerLookup.rowCount === 0) {
      throw new NotFoundError('Penawaran tidak ditemukan.');
    }

    const offer = offerLookup.rows[0]!;
    commodityCode = offer.commodity_code;
    const reqId = offer.requirement_id;

    const reqLock = await client.query(
      'SELECT id, target_kg, budget_idr FROM purchase_requirements WHERE id = $1 FOR UPDATE',
      [reqId]
    );
    const reqRow = reqLock.rows[0];
    await releaseExpiredReservations(client);

    // R-07: Re-read offer status after releasing expired reservations and enforce allowed states only
    const freshStatusRes = await client.query<{ status: string }>(
      'SELECT status FROM offers WHERE id = $1',
      [offerId]
    );
    const currentStatus = freshStatusRes.rows[0]?.status ?? offer.status;
    if (currentStatus === 'EXPIRED') {
      // Persist the expiration transition before rejecting the operator's accept attempt
      await client.query('COMMIT');
      committed = true;
      throw new DomainConflictError(
        'Penawaran ini sudah kedaluwarsa dan reservasi kapasitasnya telah dilepaskan.'
      );
    }
    if (currentStatus !== 'PENDING_APPROVAL' && currentStatus !== 'EXCEPTION_REQUESTED') {
      throw new DomainConflictError(
        `Penawaran ini tidak dapat diputuskan karena statusnya saat ini ${currentStatus}.`
      );
    }

    const polRes = await client.query(
      'SELECT version FROM purchase_policies WHERE requirement_id = $1 AND is_active = TRUE ORDER BY version DESC LIMIT 1',
      [reqId]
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
        [reqId, offerId]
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
        [offerId, reqId, qtyKg, amountIdr]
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
    committed = true;
  } catch (err) {
    if (!committed) {
      await client.query('ROLLBACK');
    }
    throw err;
  } finally {
    client.release();
  }

  return getDashboardSummary(commodityCode);
}

export async function activateNewPolicy(input: {
  commodityCode?: string;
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
  const code = resolveCommodityCode(input.commodityCode);
  const seed = getSeedConfig(code);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      'SELECT id FROM purchase_requirements WHERE id = $1 FOR UPDATE',
      [seed.reqId]
    );

    const latestRes = await client.query(
      'SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM purchase_policies WHERE requirement_id = $1',
      [seed.reqId]
    );
    const nextVersion = Number(latestRes.rows[0].max_ver) + 1;

    await client.query(
      'UPDATE purchase_policies SET is_active = FALSE WHERE requirement_id = $1 AND is_active = TRUE',
      [seed.reqId]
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
        seed.reqId,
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
        seed.reqId,
        nextVersion,
        JSON.stringify({
          detail: `Mengaktifkan kebijakan ${code} versi ${nextVersion}: harga awal Rp ${input.initialPriceIdr.toLocaleString('id-ID')}/kg, batas maksimum Rp ${input.maxPriceIdr.toLocaleString('id-ID')}/kg.`,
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

  return getDashboardSummary(code);
}

export async function updatePurchaseRequirement(input: {
  commodityCode?: string;
  targetKg: number;
  budgetIdr: number;
  status: 'ACTIVE' | 'PAUSED' | 'CLOSED';
}): Promise<DashboardSummary> {
  await ensureDemoSeeded();
  const code = resolveCommodityCode(input.commodityCode);
  const seed = getSeedConfig(code);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      'SELECT id FROM purchase_requirements WHERE id = $1 FOR UPDATE',
      [seed.reqId]
    );

    const capRes = await client.query<{ committed_kg: number; committed_idr: string }>(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('ALLOCATED', 'HELD') THEN quantity_kg ELSE 0 END), 0)::float8 AS committed_kg,
         COALESCE(SUM(CASE WHEN status IN ('ALLOCATED', 'HELD') THEN amount_idr ELSE 0 END), 0)::bigint AS committed_idr
       FROM capacity_reservations
       WHERE requirement_id = $1`,
      [seed.reqId]
    );
    const committedKg = Number(capRes.rows[0]?.committed_kg ?? 0);
    const committedIdr = Number(capRes.rows[0]?.committed_idr ?? 0);

    if (input.targetKg < committedKg) {
      throw new DomainConflictError(
        `Target kuota tidak boleh lebih kecil dari volume yang sudah dialokasikan/ditahan (${committedKg} kg).`
      );
    }
    if (input.budgetIdr < committedIdr) {
      throw new DomainConflictError(
        `Pagu anggaran tidak boleh lebih kecil dari nilai yang sudah dialokasikan/ditahan (Rp ${committedIdr.toLocaleString('id-ID')}).`
      );
    }

    await client.query(
      `UPDATE purchase_requirements
       SET target_kg = $2, budget_idr = $3, status = $4, updated_at = NOW()
       WHERE id = $1`,
      [seed.reqId, input.targetKg, Math.round(input.budgetIdr), input.status]
    );

    const polRes = await client.query<{ version: number }>(
      'SELECT version FROM purchase_policies WHERE requirement_id = $1 AND is_active = TRUE ORDER BY version DESC LIMIT 1',
      [seed.reqId]
    );
    const policyVersion = Number(polRes.rows[0]?.version ?? 1);

    await client.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
       VALUES ($1, 'OPERATOR', 'Operator (DEMO)', 'REQUIREMENT_UPDATED', 'purchase_requirement', $2, $3, $4::jsonb)`,
      [
        DEMO_ORG_ID,
        seed.reqId,
        policyVersion,
        JSON.stringify({
          detail: `Memperbarui kebutuhan ${code}: target ${input.targetKg} kg, pagu Rp ${Math.round(input.budgetIdr).toLocaleString('id-ID')}, status ${input.status}.`,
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

  return getDashboardSummary(code);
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
  await pool.query(`UPDATE call_sessions SET state = $2, ended_at = NOW() WHERE call_sid = $1`, [
    callSid,
    stateValue,
  ]);
}

export async function getMarketReferenceForAgent(commodity?: string) {
  const code = resolveCommodityCode(commodity);
  const summary = await getDashboardSummary(code);
  return {
    commodityCode: code,
    commodity: summary.requirement.commodityName,
    source: summary.marketReference.source,
    observedDate: summary.marketReference.observedDate,
    region: summary.marketReference.region,
    marketLevel: summary.marketReference.marketLevel,
    priceIdrPerKg: summary.marketReference.priceIdr,
    validationStatus: summary.marketReference.validationStatus,
    isStale: summary.marketReference.isStale,
    disclaimer: summary.marketReference.note,
  };
}

export async function getPurchaseRequirementsForAgent(commodity?: string) {
  const code = resolveCommodityCode(commodity);
  const summary = await getDashboardSummary(code);
  return {
    selectedCommodity: {
      code,
      name: summary.requirement.commodityName,
      remainingCapacityKg: summary.requirement.remainingKg,
      qualityCriteria: summary.activePolicy.qualityCriteria,
      policyVersion: summary.activePolicy.version,
    },
    allActiveCommodities: summary.commodities.map((c) => ({
      code: c.code,
      name: c.name,
      remainingKg: c.remainingKg,
    })),
  };
}

export async function checkDeliveryTermsForAgent(input: {
  commodityCode?: string;
  location: string;
  readyDate: string;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
}) {
  const code = resolveCommodityCode(input.commodityCode);
  const summary = await getDashboardSummary(code);
  return {
    available: true,
    commodityCode: code,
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
  commodityCode?: string;
  draftId?: string;
  quantityKg: number;
  transportMode: 'SELF_DELIVERY' | 'PICKUP';
  farmerRequestedPriceIdr?: number;
  negotiationRound?: number;
}) {
  await ensureDemoSeeded();
  const code = resolveCommodityCode(input.commodityCode);
  const seed = getSeedConfig(code);
  const summary = await getDashboardSummary(code);

  const polRes = await pool.query<{ id: string; quote_ttl_minutes: number }>(
    `SELECT id, quote_ttl_minutes
     FROM purchase_policies
     WHERE requirement_id = $1 AND is_active = TRUE
     ORDER BY version DESC
     LIMIT 1`,
    [seed.reqId]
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
  const termsSummary = `Komoditas: ${summary.requirement.commodityName}. Mutu: ${summary.activePolicy.qualityCriteria}. Pengiriman: ${input.transportMode}.`;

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
    commodityCode: code,
    commodityName: summary.requirement.commodityName,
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
    trimmed.length > 6 ? `${trimmed.slice(0, 4)}****${trimmed.slice(-3)}` : 'kontak-tersamarkan';

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO farmers (organization_id, name, contact_masked, contact_hash, location, verification_status)
     VALUES ($1, $2, $3, $4, $5, 'UNVERIFIED')
     RETURNING id`,
    [DEMO_ORG_ID, farmerName.trim() || 'Petani Penelepon', masked, hash, location || 'Wilayah Contoh']
  );
  return inserted.rows[0]!.id;
}

export async function saveOfferDraftForAgent(input: {
  commodityCode?: string;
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
  const seed = getSeedConfig(resolveCommodityCode(input.commodityCode));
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
        seed.reqId,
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
  commodityCode?: string;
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
  const code = resolveCommodityCode(input.commodityCode);
  const seed = getSeedConfig(code);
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
        seed.reqId,
        validSessionId,
        input.quantityKg,
        Math.round(input.requestedPricePerKgIdr),
        input.transportMode,
        input.readyDate,
        `Permintaan pengecualian harga (${code}) dari ${input.farmerName}: ${input.quantityKg} kg Rp ${Math.round(input.requestedPricePerKgIdr).toLocaleString('id-ID')}/kg.`,
        input.reason,
        input.idempotencyKey,
      ]
    );

    const polRes = await client.query<{ version: number }>(
      `SELECT version FROM purchase_policies WHERE requirement_id = $1 AND is_active = TRUE ORDER BY version DESC LIMIT 1`,
      [seed.reqId]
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
          detail: `Pengecualian harga (${code}) dicatat untuk ${input.farmerName}: ${input.quantityKg} kg Rp ${Math.round(input.requestedPricePerKgIdr).toLocaleString('id-ID')}/kg (${input.reason}).`,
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
  commodityCode?: string;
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
  const code = resolveCommodityCode(input.commodityCode);
  const seed = getSeedConfig(code);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lock requirement row first so simultaneous confirmations serialize cleanly (R-08)
    const reqLock = await client.query<{
      status: string;
      target_kg: string;
      budget_idr: string;
    }>(
      `SELECT status, target_kg, budget_idr FROM purchase_requirements WHERE id = $1 FOR UPDATE`,
      [seed.reqId]
    );
    const reqRow = reqLock.rows[0]!;

    // Re-check idempotency after acquiring row lock so simultaneous identical quotes deduplicate cleanly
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

    // P0-1 & P0-2: Require non-empty farmer confirmation transcript and valid quoteId
    if (!input.confirmationTranscript || !input.confirmationTranscript.trim()) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Ucapan persetujuan eksplisit dari petani wajib ada sebelum menyimpan penawaran.',
      };
    }

    if (!input.quoteId || !/^[0-9a-f-]{36}$/i.test(input.quoteId)) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Referensi penawaran (quote_id) tidak valid. Hitung penawaran terlebih dahulu.',
      };
    }

    // P0-2: Block confirmation if buyer paused or closed purchasing mid-call
    if (reqRow.status !== 'ACTIVE') {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: `Kebutuhan pembelian untuk komoditas ini saat ini berstatus ${reqRow.status} dan tidak menerima penawaran baru.`,
      };
    }

    // Release expired holds atomically inside the locked transaction (P1)
    await releaseExpiredReservations(client);

    const polRes = await client.query<{
      id: string;
      version: number;
      max_price_idr: string;
      reservation_ttl_minutes: number;
    }>(
      `SELECT id, version, max_price_idr, reservation_ttl_minutes
       FROM purchase_policies
       WHERE requirement_id = $1 AND is_active = TRUE
       ORDER BY version DESC LIMIT 1`,
      [seed.reqId]
    );
    const pol = polRes.rows[0]!;

    // P0-2: Validate quote exists, is unexpired, matches active policy version, and matches qty/price/transport
    const quoteRes = await client.query<{
      id: string;
      policy_id: string;
      policy_version: number;
      price_per_kg_idr: string;
      quantity_kg: string;
      transport_mode: string;
      expires_at: string;
    }>(
      `SELECT id, policy_id, policy_version, price_per_kg_idr, quantity_kg, transport_mode, expires_at
       FROM quotes
       WHERE id = $1`,
      [input.quoteId]
    );

    if (quoteRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Penawaran (quote) tidak ditemukan. Hitung penawaran baru terlebih dahulu.',
      };
    }

    const quote = quoteRes.rows[0]!;
    if (new Date(quote.expires_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Masa berlaku penawaran (quote) sudah habis. Hitung ulang dan minta konfirmasi ulang petani.',
      };
    }

    if (quote.policy_id !== pol.id || Number(quote.policy_version) !== Number(pol.version)) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Kebijakan harga pengepul telah diperbarui selama percakapan. Hitung penawaran baru dan minta konfirmasi ulang petani.',
      };
    }

    if (
      Math.abs(Number(quote.quantity_kg) - input.quantityKg) > 0.001 ||
      Number(quote.price_per_kg_idr) !== Math.round(input.pricePerKgIdr) ||
      quote.transport_mode !== input.transportMode
    ) {
      await client.query('ROLLBACK');
      return {
        confirmed: false,
        reason: 'Detail jumlah, harga, atau pengiriman tidak cocok dengan penawaran (quote) yang dihitung.',
      };
    }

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
      [seed.reqId]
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

    const summaryText = `Penawaran terkonfirmasi (${code}) dari ${input.farmerName}: ${input.quantityKg} kg Rp ${Math.round(input.pricePerKgIdr).toLocaleString('id-ID')}/kg (${input.transportMode}). Konfirmasi: "${input.confirmationTranscript}".`;

    const offerRes = await client.query<{ id: string }>(
      `INSERT INTO offers
        (organization_id, farmer_id, requirement_id, quote_id, call_session_id, status,
         quantity_kg, price_per_kg_idr, transport_mode, ready_date, quality_notes, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'PENDING_APPROVAL', $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        DEMO_ORG_ID,
        farmerId,
        seed.reqId,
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
      [offerId, seed.reqId, input.quantityKg, amountIdr, expiresAt.toISOString()]
    );

    await client.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, policy_version, payload)
       VALUES ($1, 'AGENT', 'Voice AI Agent', 'OFFER_CONFIRMED_BY_FARMER', 'offer', $2, $3, $4::jsonb)`,
      [
        DEMO_ORG_ID,
        offerId,
        Number(pol.version),
        JSON.stringify({
          detail: `Petani ${input.farmerName} mengonfirmasi ${input.quantityKg} kg ${code} Rp ${Math.round(input.pricePerKgIdr).toLocaleString('id-ID')}/kg. Menunggu persetujuan operator.`,
        }),
      ]
    );

    await client.query('COMMIT');
    return {
      confirmed: true,
      deduplicated: false,
      offerId,
      commodityCode: code,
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
  commodityCode: string,
  source: string,
  sourceUrl: string,
  observedDate: string | null,
  observedDateKnown: boolean,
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
     ORDER BY CASE WHEN validation_status = 'VALID' THEN 0 ELSE 1 END, observed_date DESC NULLS LAST, fetched_at DESC
     LIMIT 1`,
    [commodityCode]
  );
  const prevPrice = prevRes.rows[0] ? Number(prevRes.rows[0].price_idr) : undefined;

  const validated = validateObservation(
    {
      source,
      sourceUrl,
      observedDate,
      observedDateKnown,
      commodityCode,
      sourceCommodityName,
      regionCode: 'ID-DEMO-01',
      marketLevel,
      unit: 'kg',
      priceIdr,
    },
    prevPrice
  );

  if (validated.observedDate) {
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
  } else {
    // Unknown date observations are stored with NULL observed_date and NEEDS_REVIEW (never overwriting valid dated observations)
    await pool.query(
      `INSERT INTO market_observations
        (source, source_url, observed_date, fetched_at, commodity_code, source_commodity_name,
         region_code, market_level, unit, price_idr, validation_status, import_run_id)
       VALUES ($1, $2, NULL, NOW(), $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        validated.source,
        validated.sourceUrl,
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
  }

  if (actorType === 'OPERATOR') {
    await pool.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, payload)
       VALUES ($1, $2, $3, 'MARKET_OBSERVATION_IMPORTED', 'import_run', $4, $5::jsonb)`,
      [
        DEMO_ORG_ID,
        actorType,
        actorId,
        importRunId,
        JSON.stringify({
          detail: `Observasi ${validated.sourceCommodityName} Rp ${validated.priceIdr.toLocaleString('id-ID')}/kg (${validated.observedDate}, ${validated.marketLevel}) dari ${validated.source} berstatus ${validated.validationStatus}.`,
        }),
      ]
    );
  }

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
    const parsedList = await scrapeAllPublicPrices({
      url: input.url,
      sourceName: input.sourceName,
      regionCode: 'ID-DEMO-01',
      marketLevel: input.marketLevel,
    });

    const validatedList = [];
    for (const parsed of parsedList) {
      const validated = await saveValidatedObservation(
        parsed.commodityCode,
        parsed.source,
        parsed.sourceUrl,
        parsed.observedDate,
        parsed.observedDateKnown,
        parsed.sourceCommodityName,
        parsed.marketLevel,
        parsed.priceIdr,
        runId,
        'SYSTEM',
        'Web Scraper Importer'
      );
      validatedList.push(validated);
    }

    const validCount = validatedList.filter((v) => v.validationStatus === 'VALID').length;
    const runStatus = validCount === validatedList.length ? 'SUCCESS' : 'PARTIAL';
    const notes = validatedList
      .filter((v) => v.validationReason)
      .map((v) => `${v.commodityCode}: ${v.validationReason}`)
      .join(' | ');

    await pool.query(
      `UPDATE import_runs SET status = $2, row_count = $3, error_summary = $4, finished_at = NOW() WHERE id = $1`,
      [runId, runStatus, validatedList.length, notes || null]
    );

    await pool.query(
      `INSERT INTO audit_events (organization_id, actor_type, actor_id, event_type, entity_type, entity_id, payload)
       VALUES ($1, 'SYSTEM', 'Web Scraper Importer', 'MARKET_SCRAPE_COMPLETED', 'import_run', $2, $3::jsonb)`,
      [
        DEMO_ORG_ID,
        runId,
        JSON.stringify({
          detail: `Web scraping ${input.sourceName} berhasil memuat ${validatedList.length} komoditas sayuran (${validCount} VALID).`,
        }),
      ]
    );

    return {
      ok: true,
      importRunId: runId,
      rowCount: validatedList.length,
      validated: validatedList[0],
      validatedList,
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
  commodityCode?: string;
  sourceName: string;
  sourceUrl: string;
  observedDate: string;
  marketLevel: MarketLevel;
  priceIdr: number;
}) {
  await ensureDemoSeeded();
  const code = resolveCommodityCode(input.commodityCode);
  const def = SUPPORTED_COMMODITIES.find((c) => c.code === code)!;
  const runRes = await pool.query<{ id: string }>(
    `INSERT INTO import_runs (source, status, row_count) VALUES ($1, 'RUNNING', 0) RETURNING id`,
    [`Manual (${def.standardName}): ${input.sourceName}`]
  );
  const runId = runRes.rows[0]!.id;

  const validated = await saveValidatedObservation(
    code,
    input.sourceName,
    input.sourceUrl,
    input.observedDate,
    true,
    def.standardName,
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
    summary: await getDashboardSummary(code),
  };
}
