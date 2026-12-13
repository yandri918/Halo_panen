-- Halo Panen — Initial PostgreSQL Schema (PRD v1.0 Section 10, 11, 14)
-- Monetary values are stored as BIGINT (integer IDR).
-- Weights are stored as NUMERIC(12,3) (kilograms) to avoid floating-point drift.
-- All timestamps are TIMESTAMPTZ (UTC).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  region_code TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jayapura',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('OPERATOR', 'ADMIN')),
  auth_reference TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS farmers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  contact_masked TEXT NOT NULL,
  contact_hash TEXT NOT NULL,
  location TEXT,
  verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (verification_status IN ('UNVERIFIED', 'CALLBACK_VERIFIED', 'OPERATOR_VERIFIED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commodities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  standard_name TEXT NOT NULL,
  aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  base_unit TEXT NOT NULL DEFAULT 'kg'
);

CREATE TABLE IF NOT EXISTS import_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED')),
  row_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT
);

CREATE TABLE IF NOT EXISTS market_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  observed_date DATE NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  commodity_code TEXT NOT NULL REFERENCES commodities(code),
  source_commodity_name TEXT NOT NULL,
  region_code TEXT NOT NULL,
  market_level TEXT NOT NULL CHECK (market_level IN ('PRODUCER', 'WHOLESALE', 'RETAIL')),
  unit TEXT NOT NULL DEFAULT 'kg',
  price_idr BIGINT NOT NULL CHECK (price_idr > 0),
  validation_status TEXT NOT NULL CHECK (validation_status IN ('VALID', 'NEEDS_REVIEW', 'QUARANTINED', 'DEMO')),
  import_run_id UUID REFERENCES import_runs(id),
  UNIQUE (source, observed_date, commodity_code, region_code, market_level, unit)
);

CREATE TABLE IF NOT EXISTS purchase_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  commodity_code TEXT NOT NULL REFERENCES commodities(code),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  target_kg NUMERIC(12, 3) NOT NULL CHECK (target_kg > 0),
  budget_idr BIGINT NOT NULL CHECK (budget_idr > 0),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id UUID NOT NULL REFERENCES purchase_requirements(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  initial_price_idr BIGINT NOT NULL CHECK (initial_price_idr > 0),
  max_price_idr BIGINT NOT NULL CHECK (max_price_idr >= initial_price_idr),
  concession_step_idr BIGINT NOT NULL DEFAULT 500 CHECK (concession_step_idr >= 0),
  self_delivery_bonus_idr BIGINT NOT NULL DEFAULT 0 CHECK (self_delivery_bonus_idr >= 0),
  handling_cost_idr BIGINT NOT NULL DEFAULT 0 CHECK (handling_cost_idr >= 0),
  transport_cost_idr BIGINT NOT NULL DEFAULT 0 CHECK (transport_cost_idr >= 0),
  shrinkage_reserve_idr BIGINT NOT NULL DEFAULT 0 CHECK (shrinkage_reserve_idr >= 0),
  target_margin_idr BIGINT NOT NULL DEFAULT 0 CHECK (target_margin_idr >= 0),
  quality_criteria TEXT NOT NULL,
  quote_ttl_minutes INTEGER NOT NULL DEFAULT 15 CHECK (quote_ttl_minutes > 0),
  reservation_ttl_minutes INTEGER NOT NULL DEFAULT 30 CHECK (reservation_ttl_minutes > 0),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  activated_by UUID REFERENCES users(id),
  activated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (requirement_id, version)
);

CREATE TABLE IF NOT EXISTS call_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  call_sid TEXT NOT NULL UNIQUE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  farmer_id UUID REFERENCES farmers(id),
  state TEXT NOT NULL DEFAULT 'ACTIVE',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  error_code TEXT
);

CREATE TABLE IF NOT EXISTS quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id UUID NOT NULL,
  policy_id UUID NOT NULL REFERENCES purchase_policies(id),
  policy_version INTEGER NOT NULL,
  price_per_kg_idr BIGINT NOT NULL CHECK (price_per_kg_idr > 0),
  quantity_kg NUMERIC(12, 3) NOT NULL CHECK (quantity_kg > 0),
  transport_mode TEXT NOT NULL CHECK (transport_mode IN ('SELF_DELIVERY', 'PICKUP')),
  terms_summary TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  farmer_id UUID NOT NULL REFERENCES farmers(id),
  requirement_id UUID NOT NULL REFERENCES purchase_requirements(id),
  quote_id UUID REFERENCES quotes(id),
  call_session_id UUID REFERENCES call_sessions(id),
  status TEXT NOT NULL CHECK (
    status IN (
      'DRAFT',
      'PENDING_APPROVAL',
      'EXCEPTION_REQUESTED',
      'ACCEPTED_CONDITIONAL',
      'REJECTED',
      'EXPIRED',
      'CANCELLED',
      'RECEIVED'
    )
  ),
  quantity_kg NUMERIC(12, 3) NOT NULL CHECK (quantity_kg > 0),
  price_per_kg_idr BIGINT NOT NULL CHECK (price_per_kg_idr > 0),
  transport_mode TEXT NOT NULL CHECK (transport_mode IN ('SELF_DELIVERY', 'PICKUP')),
  ready_date DATE NOT NULL,
  quality_notes TEXT,
  exception_reason TEXT,
  actual_weight_kg NUMERIC(12, 3),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS capacity_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id UUID NOT NULL UNIQUE REFERENCES offers(id) ON DELETE CASCADE,
  requirement_id UUID NOT NULL REFERENCES purchase_requirements(id),
  quantity_kg NUMERIC(12, 3) NOT NULL CHECK (quantity_kg > 0),
  amount_idr BIGINT NOT NULL CHECK (amount_idr > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('HELD', 'ALLOCATED', 'RELEASED', 'EXPIRED')),
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('FARMER', 'OPERATOR', 'AGENT', 'SYSTEM')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  policy_version INTEGER,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_offers_requirement_status ON offers (requirement_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_req_status ON capacity_reservations (requirement_id, status);
CREATE INDEX IF NOT EXISTS idx_market_obs_lookup ON market_observations (commodity_code, region_code, market_level, observed_date DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_events (entity_type, entity_id, created_at DESC);
