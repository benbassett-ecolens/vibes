-- Each push of the "Daily Briefing Data" spreadsheet (scheduled or from Settings), so the Settings page can show the last run.
CREATE TABLE briefing_publishes (
  id          bigserial PRIMARY KEY,
  trigger     text NOT NULL,              -- scheduled | manual
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL DEFAULT 'running',  -- running | ok | error
  rows        int NOT NULL DEFAULT 0,
  error       text
);
