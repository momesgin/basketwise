-- Accounts (signed in through Supabase), extensions linked to an account, and
-- "help others" tasks: stale tracked products handed to opted-in helpers.

CREATE TABLE users (
  id            bigserial PRIMARY KEY,
  auth_subject  text NOT NULL UNIQUE,       -- the sign-in provider's user id (JWT "sub")
  email         text,
  disabled      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- An extension contributor belongs to the account that linked it. Collector
-- contributors (developer tools) have none.
ALTER TABLE contributors ADD COLUMN user_id bigint REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE contributors ADD COLUMN last_used_at timestamptz;
CREATE INDEX contributors_user ON contributors (user_id) WHERE user_id IS NOT NULL;

-- Whose list a line is on. Null for lines saved before accounts existed.
ALTER TABLE user_items ADD COLUMN user_id bigint REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX user_items_user ON user_items (user_id);

CREATE INDEX contributions_recent ON contributions (contributor_id, received_at DESC);

-- A stale tracked product given to one helper. Nobody else gets it for 12 hours.
CREATE TABLE help_tasks (
  id                bigserial PRIMARY KEY,
  product_id        bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_location_id bigint NOT NULL REFERENCES store_locations(id),
  contributor_id    bigint NOT NULL REFERENCES contributors(id) ON DELETE CASCADE,
  leased_at         timestamptz NOT NULL DEFAULT now(),
  done_at           timestamptz
);
CREATE INDEX help_tasks_product ON help_tasks (product_id, store_location_id, leased_at DESC);
CREATE INDEX help_tasks_contributor ON help_tasks (contributor_id, leased_at DESC);
