-- Core schema. Prices are append-only snapshots so price history comes for free.

CREATE TABLE stores (
  id            text PRIMARY KEY,           -- 'saveon', 'superstore', ...
  name          text NOT NULL
);

CREATE TABLE store_locations (
  id            bigserial PRIMARY KEY,
  store_id      text NOT NULL REFERENCES stores(id),
  location_id   text NOT NULL,              -- the retailer's own store id ('937', '1517')
  name          text,
  postal_code   text,
  UNIQUE (store_id, location_id)
);

-- One row per product per store (not per location: Save-On and PC Express
-- use the same product id at every location).
CREATE TABLE products (
  id                bigserial PRIMARY KEY,
  store_id          text NOT NULL REFERENCES stores(id),
  store_product_id  text NOT NULL,
  name              text NOT NULL,
  brand             text,
  size_text         text,
  size_unit         text,                   -- g | ml | ea
  size_total        numeric,
  size_count        integer,
  upc               text,
  url               text,
  image_url         text,
  raw               jsonb,                  -- the store's own record, to re-parse later
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, store_product_id)
);
CREATE INDEX products_upc ON products (upc) WHERE upc IS NOT NULL;

CREATE TABLE price_snapshots (
  id                bigserial PRIMARY KEY,
  product_id        bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_location_id bigint NOT NULL REFERENCES store_locations(id),
  price             numeric(10, 2) NOT NULL,
  regular_price     numeric(10, 2),
  unit_price_text   text,
  in_stock          boolean,
  fetched_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_snapshots_latest ON price_snapshots (product_id, store_location_id, fetched_at DESC);

-- A line on someone's list. No users table yet: single-user while testing.
CREATE TABLE user_items (
  id            bigserial PRIMARY KEY,
  text          text NOT NULL,
  brand         text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- What the matcher proposed for an item at a store, and what the user confirmed.
-- Once confirmed, pricing that item again is a lookup with no search and no LLM call.
CREATE TABLE item_matches (
  id            bigserial PRIMARY KEY,
  user_item_id  bigint NOT NULL REFERENCES user_items(id) ON DELETE CASCADE,
  store_id      text NOT NULL REFERENCES stores(id),
  verdict       text NOT NULL CHECK (verdict IN ('exact', 'choose', 'alternatives', 'not_found')),
  reason        text,
  judge         text,
  proposed      bigint[] NOT NULL DEFAULT '{}',   -- product ids offered as matches
  alternatives  bigint[] NOT NULL DEFAULT '{}',
  confirmed_product_id bigint REFERENCES products(id),
  status        text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'rejected')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  confirmed_at  timestamptz,
  UNIQUE (user_item_id, store_id)
);

INSERT INTO stores (id, name) VALUES
  ('saveon', 'Save-On-Foods'),
  ('superstore', 'Real Canadian Superstore'),
  ('loblaws', 'Loblaws');
