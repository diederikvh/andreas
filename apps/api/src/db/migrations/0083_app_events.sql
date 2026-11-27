-- Wat mensen in de app doen: één rij per schermweergave of actie.
-- Eigen tabel in plaats van een analytics-SaaS; na 12 maanden opgeruimd
-- door de dagelijkse job in jobs/scheduler.ts.
CREATE TABLE IF NOT EXISTS app_events (
  id bigserial PRIMARY KEY,
  user_id text REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  props jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_events_created_at_idx ON app_events (created_at);
