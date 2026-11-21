import { useCallback, useEffect, useState, type FormEvent } from "react";
import { App } from "./App.js";
import { api, type ProjectInfo, type ProjectListing } from "./api.js";

/**
 * The front door (PRD §9.1): pick or create a project, then the canvas for it.
 * Switching project remounts the canvas, so nothing of the last one stays on screen.
 */
export function Root() {
  const [projects, setProjects] = useState<ProjectListing[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await api.projects();
    setProjects(r.projects);
    setActive(r.active);
    return r;
  }, []);

  useEffect(() => {
    void refresh().catch((e: Error) => setError(e.message));
  }, [refresh]);

  const enter = useCallback(
    async (run: () => Promise<ProjectInfo>) => {
      try {
        setError(null);
        const p = await run();
        // The breadcrumbs belong to the last project.
        history.replaceState(null, "", location.pathname);
        await refresh();
        setActive(p.slug);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [refresh],
  );
  const use = (slug: string) => enter(() => api.useProject(slug));
  const create = (name: string) => enter(() => api.createProject(name));

  if (!projects) return <div className="sv-start">{error && <p className="sv-error">{error}</p>}</div>;
  if (!active) return <ProjectList projects={projects} error={error} onUse={(s) => void use(s)} onCreate={(n) => void create(n)} />;
  return (
    <App
      key={active}
      projects={projects}
      project={active}
      onSwitch={(s) => void use(s)}
      onNew={() => setActive(null)}
      onProjectChanged={() => void refresh()}
    />
  );
}

function ProjectList(props: {
  projects: ProjectListing[];
  error: string | null;
  onUse: (slug: string) => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) props.onCreate(name.trim());
  };
  return (
    <div className="sv-start" data-testid="sv-projects">
      <div className="sv-start-card">
        <span className="sv-brand">Spatial Views</span>
        {props.projects.length > 0 && (
          <ul className="sv-project-list" aria-label="Projects">
            {props.projects.map((p) => (
              <li key={p.slug}>
                <button type="button" className="sv-row" onClick={() => props.onUse(p.slug)}>
                  <span className="sv-row-label">{p.name}</span>
                  {p.kind === "repo" && <span className="sv-chip">repo</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        <form className="sv-create" onSubmit={submit}>
          <h1>Create a project</h1>
          <input aria-label="Project name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <button type="submit" className="sv-btn sv-btn-primary" disabled={!name.trim()}>
            Create
          </button>
        </form>
        {props.error && <p className="sv-error">{props.error}</p>}
      </div>
    </div>
  );
}

/** The header's project selector. */
export function ProjectSelect(props: { projects: ProjectListing[]; project: string; onSwitch: (slug: string) => void; onNew: () => void }) {
  return (
    <select
      className="sv-project-select"
      aria-label="Project"
      data-testid="sv-project-select"
      value={props.project}
      onChange={(e) => (e.target.value === "" ? props.onNew() : props.onSwitch(e.target.value))}
    >
      {props.projects.map((p) => (
        <option key={p.slug} value={p.slug}>
          {p.name}
        </option>
      ))}
      <option value="">New project…</option>
    </select>
  );
}

/** The project's sources: the folders it reads, and nothing else. `version` changes re-read them. */
export function SourcesPanel(props: { version: number }) {
  const [p, setP] = useState<ProjectInfo | null>(null);
  useEffect(() => {
    void api.project().then(setP, () => setP(null));
  }, [props.version]);
  if (!p) return null;
  if (p.sources.length === 0) return <p className="sv-empty-note">No sources yet.</p>;
  return (
    <section className="sv-section" data-testid="sv-sources">
      <ul>
        {p.sources.map((s) => (
          <li key={s.id} className="sv-source">
            <div className="sv-source-head">
              <span className="sv-row-label">{s.name ?? s.id}</span>
              <span className="sv-chip">{s.kind}</span>
            </div>
            <code className="sv-source-path" title={s.path}>
              {s.path}
            </code>
          </li>
        ))}
      </ul>
    </section>
  );
}
