-- Monthly product lines now carry their own length (term_months) and it drives first-year and
-- contract value. The column was never editable before, so every line still holds the default 12:
-- seed it from the deal's contract length so reported contract values do not change.
UPDATE deal_products dp SET term_months = d.contract_months
FROM deals d WHERE d.id = dp.deal_id AND dp.pricing_type = 'monthly' AND d.contract_months IS NOT NULL AND dp.term_months = 12;
