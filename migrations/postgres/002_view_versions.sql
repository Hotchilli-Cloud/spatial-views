-- Spatial Views: every saved version of a View (Docs keep theirs in doc_versions).
-- One row per version: id is `<view id>@<n>`, data is {n, at, by, note?, name?, restored_from?, data}.
-- Versions are only added (and named); restore writes a new one, nothing is deleted
-- unless the project caps how many unnamed versions a View keeps.

CREATE TABLE IF NOT EXISTS view_versions (
  id          text NOT NULL,
  project_id  text NOT NULL,
  data        jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  PRIMARY KEY (project_id, id)
);

DROP TRIGGER IF EXISTS view_versions_notify ON view_versions;
CREATE TRIGGER view_versions_notify AFTER INSERT OR UPDATE OR DELETE ON view_versions
  FOR EACH ROW EXECUTE FUNCTION spatial_views_notify();
