-- Add operator cost-input fields to purchase_policies for transparent rule calculation
ALTER TABLE purchase_policies
  ADD COLUMN IF NOT EXISTS estimated_selling_price_idr BIGINT NOT NULL DEFAULT 48000,
  ADD COLUMN IF NOT EXISTS shrinkage_percent NUMERIC(5, 2) NOT NULL DEFAULT 5.0;
