-- Business units become a managed list (Settings → Business units): rename, add, remove.
-- Products and deals keep referencing the unit by key; renaming a unit's name never touches them,
-- and removing a unit clears it from the products and deals that carried it.
CREATE TABLE business_units (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key        text NOT NULL UNIQUE,
  name       text NOT NULL UNIQUE,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER business_units_set_updated_at BEFORE UPDATE ON business_units FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO business_units (key, name, position) VALUES
  ('var_services', 'VAR Services', 0),
  ('isv_services', 'ISV Services', 1),
  ('ai_services',  'AI Services',  2),
  ('econet',       'EcoNet',       3);

-- Drop the hard-coded CHECKs, rename ERP Services → VAR Services, then enforce with foreign keys.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_business_unit_check;
ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_business_unit_check;
UPDATE products SET business_unit = 'var_services' WHERE business_unit = 'erp_services';
UPDATE deals SET business_unit = 'var_services' WHERE business_unit = 'erp_services';
ALTER TABLE products ADD CONSTRAINT products_business_unit_fkey
  FOREIGN KEY (business_unit) REFERENCES business_units(key) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE deals ADD CONSTRAINT deals_business_unit_fkey
  FOREIGN KEY (business_unit) REFERENCES business_units(key) ON UPDATE CASCADE ON DELETE SET NULL;
