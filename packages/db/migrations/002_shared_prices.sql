-- Shared price cache: prices arrive as contributions (from the collector now,
-- from shoppers' extensions later). Each is checked before it becomes a price.

CREATE TABLE contributors (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('collector', 'extension')),
  label         text NOT NULL UNIQUE,
  token_hash    text UNIQUE,                -- sha-256 of the bearer token; null = in-process only
  disabled      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contributions (
  id                bigserial PRIMARY KEY,
  contributor_id    bigint NOT NULL REFERENCES contributors(id),
  store_location_id bigint NOT NULL REFERENCES store_locations(id),
  product_id        bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price             numeric(10, 2) NOT NULL,
  regular_price     numeric(10, 2),
  unit_price_text   text,
  in_stock          boolean,
  fetched_at        timestamptz NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  status            text NOT NULL CHECK (status IN ('accepted', 'held', 'rejected')),
  reason            text
);
CREATE INDEX contributions_held ON contributions (product_id, store_location_id, received_at DESC) WHERE status = 'held';

-- Which contribution a price came from (null for prices saved before this migration).
ALTER TABLE price_snapshots ADD COLUMN contribution_id bigint REFERENCES contributions(id);
