-- Allow NULL observed_date when a scraped source does not publish a verifiable date (P0-3)
ALTER TABLE market_observations
  ALTER COLUMN observed_date DROP NOT NULL;
