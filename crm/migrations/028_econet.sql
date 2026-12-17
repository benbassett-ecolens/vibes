-- EcoNet link (README "EcoNet"): the nightly roster sync stamps each VAR / ISV company with its
-- EcoNet record and seat usage, and logs each run so Settings can show the last one.
ALTER TABLE companies
  ADD COLUMN econet_id text UNIQUE,
  ADD COLUMN econet_kind text CHECK (econet_kind IN ('var', 'isv')),
  ADD COLUMN econet_status text,
  ADD COLUMN econet_licensed_users int,
  ADD COLUMN econet_active_users int,
  ADD COLUMN econet_ecosystems text[] NOT NULL DEFAULT '{}',
  ADD COLUMN econet_last_sign_in_at timestamptz,
  ADD COLUMN econet_overage_opened_at timestamptz,
  ADD COLUMN econet_synced_at timestamptz;
CREATE INDEX companies_domain_lower_idx ON companies (lower(domain)) WHERE domain IS NOT NULL;

CREATE TABLE econet_syncs (
  id          bigserial PRIMARY KEY,
  trigger     text NOT NULL,              -- scheduled | manual
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL DEFAULT 'running',  -- running | ok | error
  vars        int NOT NULL DEFAULT 0,
  isvs        int NOT NULL DEFAULT 0,
  created     int NOT NULL DEFAULT 0,
  matched     int NOT NULL DEFAULT 0,
  tasks       int NOT NULL DEFAULT 0,
  error       text
);
