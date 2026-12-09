-- Business units: ERP Services, ISV Services, AI Services, EcoNet. Every product maps to one; a deal
-- carries a primary unit that is filled from its first product line unless someone sets it by hand.
ALTER TABLE products ADD COLUMN business_unit text
  CHECK (business_unit IN ('erp_services', 'isv_services', 'ai_services', 'econet'));
ALTER TABLE deals ADD COLUMN business_unit text
  CHECK (business_unit IN ('erp_services', 'isv_services', 'ai_services', 'econet'));
CREATE INDEX deals_business_unit_idx ON deals(business_unit) WHERE archived_at IS NULL;

-- Seed the catalogue from product names.
UPDATE products SET business_unit = CASE
  WHEN name ILIKE '%econet%' THEN 'econet'
  WHEN name ILIKE '%isv%' THEN 'isv_services'
  WHEN name ILIKE 'ai %' OR name ILIKE '%ai build%' OR name ILIKE '%ai monthly%' OR name ILIKE '% ai %' THEN 'ai_services'
  WHEN name ILIKE '%erp%' THEN 'erp_services'
  END
WHERE business_unit IS NULL;

-- A deal's unit follows its first product line that has one, but only while the deal has no unit of its own.
CREATE OR REPLACE FUNCTION fill_deal_business_unit(p_deal_id uuid) RETURNS void AS $$
  UPDATE deals d SET business_unit = (
    SELECT p.business_unit FROM deal_products dp JOIN products p ON p.id = dp.product_id
    WHERE dp.deal_id = d.id AND p.business_unit IS NOT NULL ORDER BY dp.position LIMIT 1)
  WHERE d.id = p_deal_id AND d.business_unit IS NULL;
$$ LANGUAGE sql;

CREATE OR REPLACE FUNCTION deal_products_fill_business_unit() RETURNS trigger AS $$
BEGIN
  PERFORM fill_deal_business_unit(COALESCE(NEW.deal_id, OLD.deal_id));
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER deal_products_business_unit AFTER INSERT OR UPDATE OF product_id, position ON deal_products
  FOR EACH ROW EXECUTE FUNCTION deal_products_fill_business_unit();

-- Mapping a product later fills every deal that carries it and has no unit yet.
CREATE OR REPLACE FUNCTION products_fill_business_unit() RETURNS trigger AS $$
BEGIN
  IF NEW.business_unit IS NOT NULL AND NEW.business_unit IS DISTINCT FROM OLD.business_unit THEN
    PERFORM fill_deal_business_unit(dp.deal_id) FROM deal_products dp WHERE dp.product_id = NEW.id;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER products_business_unit AFTER UPDATE OF business_unit ON products
  FOR EACH ROW EXECUTE FUNCTION products_fill_business_unit();

-- Backfill existing deals from their lines.
SELECT fill_deal_business_unit(d.id) FROM deals d WHERE d.business_unit IS NULL;
