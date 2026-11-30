-- The pipeline sheet gained a "Discovery of SOW" stage between Demo of Ecolens and Proposal.
-- Add it to any pipeline that has the Ecolens stage set and lacks it, shifting later stages down.
DO $$
DECLARE p record; demo_pos integer;
BEGIN
  FOR p IN SELECT DISTINCT pipeline_id FROM stages WHERE name = 'Demo of Ecolens' LOOP
    IF NOT EXISTS (SELECT 1 FROM stages WHERE pipeline_id = p.pipeline_id AND lower(name) = 'discovery of sow') THEN
      SELECT position INTO demo_pos FROM stages WHERE pipeline_id = p.pipeline_id AND name = 'Demo of Ecolens';
      UPDATE stages SET position = position + 1 WHERE pipeline_id = p.pipeline_id AND position > demo_pos;
      INSERT INTO stages (pipeline_id, name, position, probability, kind, forecast_category, rot_after_days, color)
      VALUES (p.pipeline_id, 'Discovery of SOW', demo_pos + 1, 40, 'open', 'pipeline', 14, '#0f8b8d');
    END IF;
  END LOOP;
END $$;
