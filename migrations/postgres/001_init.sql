-- Spatial Views: PostgresStore, first schema.
-- One row per object. `data` holds exactly what the folder file holds: the JSON
-- object, or the markdown text (as a JSON string) for docs and reports.
-- `version` counts writes, for optimistic concurrency (put with an expected version).

CREATE TABLE IF NOT EXISTS projects (
  id          text PRIMARY KEY,
  project_id  text NOT NULL,
  data        jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  CHECK (project_id = id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['views', 'gaps', 'docs', 'doc_versions', 'approvals', 'pins', 'settings', 'toolboxes', 'reports'] LOOP
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I (
         id          text NOT NULL,
         project_id  text NOT NULL,
         data        jsonb NOT NULL,
         version     integer NOT NULL DEFAULT 1,
         updated_at  timestamptz NOT NULL DEFAULT now(),
         updated_by  text,
         PRIMARY KEY (project_id, id)
       )', t);
  END LOOP;
END $$;

-- Live updates: every write is announced on the spatial_views channel, so every
-- canvas and MCP server on the same database sees it (LISTEN spatial_views).
CREATE OR REPLACE FUNCTION spatial_views_notify() RETURNS trigger AS $$
DECLARE r record;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM pg_notify('spatial_views', json_build_object(
    'table', TG_TABLE_NAME,
    'project', r.project_id,
    'id', r.id,
    'removed', TG_OP = 'DELETE'
  )::text);
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projects', 'views', 'gaps', 'docs', 'doc_versions', 'approvals', 'pins', 'settings', 'toolboxes', 'reports'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_notify', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION spatial_views_notify()', t || '_notify', t);
  END LOOP;
END $$;
