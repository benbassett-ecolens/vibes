-- Outcomes: SQLs and wins Ecolens produces FOR its clients (Ecolens acts as the client's sales
-- team). Kept apart from the Ecolens pipeline. Fees come from per-client terms.
CREATE TABLE client_terms (
  company_id   uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  sql_fee      numeric(12, 2) NOT NULL DEFAULT 0,      -- $ per accepted SQL
  win_pct      numeric(6, 3)  NOT NULL DEFAULT 0,      -- % of accepted LCV per win
  notes        text,
  effective_from date,
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outcomes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  partner_company_id uuid REFERENCES companies(id) ON DELETE SET NULL,
  partner_name       text,                            -- as written when no partner record matches
  customer_name      text NOT NULL,                   -- the client's customer; a name, not a record
  product            text,
  sql_at             date,                            -- SQL submitted
  won_at             date,
  lost_at            date,
  lcv_reported       numeric(14, 2),                  -- what the client said the deal was worth
  lcv_accepted       numeric(14, 2),                  -- what they agreed to pay on (after challenges)
  sql_fee            numeric(12, 2) NOT NULL DEFAULT 0,
  win_fee            numeric(12, 2) NOT NULL DEFAULT 0,
  fees_manual        boolean NOT NULL DEFAULT false,  -- true = fees typed by hand, not recomputed from terms
  status             text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'accepted', 'adjusted', 'declined', 'invoiced', 'paid')),
  decided_by         text,                            -- who at the client accepted / adjusted / declined
  decided_at         date,
  period             date NOT NULL,                   -- first of the month the outcome is billed in
  invoice_ref        text,
  notes              text,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  archived_at        timestamptz
);
CREATE INDEX outcomes_client_idx ON outcomes(client_company_id, period DESC) WHERE archived_at IS NULL;
CREATE INDEX outcomes_period_idx ON outcomes(period DESC) WHERE archived_at IS NULL;
CREATE INDEX outcomes_partner_idx ON outcomes(partner_company_id);
CREATE TRIGGER outcomes_updated BEFORE UPDATE ON outcomes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER client_terms_updated BEFORE UPDATE ON client_terms FOR EACH ROW EXECUTE FUNCTION set_updated_at();
