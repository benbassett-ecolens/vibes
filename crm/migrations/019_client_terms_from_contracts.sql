-- Outcome terms for the clients with a signed agreement, taken from the Client Contracts folder
-- (Drive, 30 Nov 2026). Matched by company name; a company that is not in the CRM is skipped.
-- Pending agreements (PSI, Ancora, iStream, Sterling) are deliberately not seeded.
DO $$
DECLARE
  r record;
  cid uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (ARRAY['fazeshift'], 250, 12,
     'Consulting Services Agreement, 17 Jun 2026 (12-month term, auto-renews). $250 per accepted SAL (partner intro with named account and contact, meeting with a Fazeshift AE, confirmed ICP fit, use case and timeline). 12% of partner-sourced closed-won revenue on the first 12 months of ARR. Attribution determined by the client in good faith.',
     '2026-06-17'),
    (ARRAY['idynamics'], 250, 10,
     'Consulting Services Agreement v1.1, Jun 2026 (6-month term, auto-renews). $250 per lead delivered (accepted SAL: partner intro, discovery meeting with an AE, confirmed profile fit). 10% of partner-sourced closed-won revenue.',
     '2026-06-04'),
    (ARRAY['data courage'], 250, 10,
     'Consulting Services Agreement, Jun 2026 (6-month term, auto-renews). $250 per accepted SAL. 10% of partner-sourced closed-won revenue on the first 12 months of ARR.',
     '2026-06-05'),
    (ARRAY['aqueducts consulting', 'aqueducts', '7stories|aqueducts'], 1000, 10,
     'Consulting Services Agreement, Jul 2026 (6-month term, auto-renews, 60-day notice). $1,000 per lead delivered. 10% of the partner-sourced LIFETIME value of closed-won revenue: enter lifetime value as the LCV.',
     '2026-07-20'),
    (ARRAY['powercloud', 'powercloud erp', 'power cloud consulting'], 250, 50,
     'Consulting Services Agreement, Oct 2026; services run 1 Nov 2026 to 31 Oct 2027, no auto-renew. Qualified Lead: $250 once the prospect sits through a 30-minute rapid assessment presentation and the client accepts it in writing; no commission is payable on a prospect whose lead fee was not paid. Wins are NOT a single percentage: (1) rapid assessment = 50% of the initial onsite assessment fee actually collected (enter that fee as the LCV so 50% applies); (2) net-new NetSuite implementation = flat $5,000 finder''s fee (tick "type the fees by hand"); (3) AF re-engagement accounts under Addendum 1 = 10% of the initial LOE value, max $2,500, no lead fee (type by hand). Exhibit B excluded accounts earn nothing.',
     '2026-11-01'),
    (ARRAY['anchor group'], 1700, 50,
     'Vendor agreement signed 20 Mar 2026 (6-month term, auto-renews, 30-day notice). Services SQL: the first six paid at $870 (offsetting the $5,000 SOW fee), $1,700 each thereafter; an SQL is a completed intro meeting where the prospect asks for further discussion. 50% of non-services referral revenue where Ecolens was the primary mover, payable once Anchor receives the funds: enter the referral revenue as the LCV. Attribution process to be agreed; Anchor may withhold attribution until then.',
     '2026-03-20'),
    (ARRAY['timecharge', 'time charge'], 0, 4,
     'Referral Agreement 19 Apr 2026 with Addenda I-III. No lead fee. 4% of Net Charging Revenue on all contracted sites in a qualified tranche, paid as revenue comes in (enter the net charging revenue as the LCV when known); 5% for National Grid Phase III program sites for 7 years from commissioning (type by hand). Capital introductions: 3% success fee on gross proceeds (Addendum III), tracked separately.',
     '2026-04-19')
  ) AS t(names, sql_fee, win_pct, notes, effective_from) LOOP
    SELECT id INTO cid FROM companies WHERE archived_at IS NULL AND lower(name) = ANY (r.names) ORDER BY created_at LIMIT 1;
    IF cid IS NOT NULL THEN
      INSERT INTO client_terms (company_id, sql_fee, win_pct, notes, effective_from)
      VALUES (cid, r.sql_fee, r.win_pct, r.notes, r.effective_from::date)
      ON CONFLICT (company_id) DO UPDATE SET sql_fee = EXCLUDED.sql_fee, win_pct = EXCLUDED.win_pct, notes = EXCLUDED.notes, effective_from = EXCLUDED.effective_from
      WHERE client_terms.sql_fee = 0 AND client_terms.win_pct = 0; -- never overwrite terms someone already set by hand
    END IF;
  END LOOP;
END $$;
