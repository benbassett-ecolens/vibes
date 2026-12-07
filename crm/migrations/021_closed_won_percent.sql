-- "Core ERP Closed Won %" is a percentage of the client's closed-won revenue again.
-- On a deal the line holds: unit_price = % of revenue, basis_amount = average contract value,
-- quantity = closed-won deals anticipated in the next 12 months. Existing dollar-estimate lines
-- are left as one-time lines so no deal value changes; remove and re-add the product to use the new fields.
UPDATE products SET pricing_type = 'percent', description = '% of the client''s closed-won revenue: enter the %, the average contract value and the deals expected in 12 months on each deal'
WHERE name = 'Core ERP Closed Won %';
