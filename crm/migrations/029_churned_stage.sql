-- "Churned": a customer that was won and later left. Last stage in every pipeline, to the right
-- of Deferred. Kind "lost" so a churned deal is closed (no open-pipeline value, no rotting),
-- asks for a lost reason on the move, and counts in win/loss reporting. Admins can rename,
-- recolour or reorder it in Settings like any stage.
INSERT INTO stages (pipeline_id, name, position, probability, kind, forecast_category, rot_after_days, color)
SELECT p.id, 'Churned', COALESCE((SELECT MAX(position) FROM stages s WHERE s.pipeline_id = p.id), -1) + 1, 0, 'lost', 'omitted', NULL, '#7a4a7a'
FROM pipelines p
WHERE NOT EXISTS (SELECT 1 FROM stages s WHERE s.pipeline_id = p.id AND lower(s.name) = 'churned');
