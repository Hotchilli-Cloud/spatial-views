import { lstat, readFile, readdir } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { mermaidBlocks } from "./docs.js";
import { UserError } from "./errors.js";
import { parseFlowchart } from "./mermaid.js";
import type { SourceKind } from "./schema.js";

/**
 * scan_source (PRD §9.3): a read-only, size-capped look at one source, so the
 * AI can draw it without reading every file. Only lstat, readdir and readFile
 * are used; symlinks are not followed; nothing is ever written.
 */

export interface ScanLimits {
  /** Files walked before stopping (the rest are counted as skipped). */
  maxFiles: number;
  /** Bytes read from any one file; larger files are listed but not read. */
  maxFileBytes: number;
  /** Bytes read in total. */
  maxTotalBytes: number;
  /** Paths listed in `tree`. */
  maxTree: number;
  /** Folder depth. */
  maxDepth: number;
  /** Hits kept per finding list (routes, queues, ...). */
  maxHits: number;
}

export const DEFAULT_LIMITS: ScanLimits = {
  maxFiles: 5000,
  maxFileBytes: 256 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxTree: 400,
  maxDepth: 12,
  maxHits: 200,
};

const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", "coverage", "vendor", "target",
  "__pycache__", ".venv", "venv", ".tox", ".idea", ".vscode", ".spatial-local", "bin", "obj",
]);

const LANGS: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".mts": "TypeScript", ".cts": "TypeScript",
  ".js": "JavaScript", ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".py": "Python", ".go": "Go", ".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".cs": "C#",
  ".rb": "Ruby", ".php": "PHP", ".swift": "Swift", ".scala": "Scala", ".c": "C", ".h": "C",
  ".cpp": "C++", ".hpp": "C++", ".sql": "SQL", ".sh": "Shell", ".ps1": "PowerShell",
  ".vue": "Vue", ".svelte": "Svelte", ".html": "HTML", ".css": "CSS", ".scss": "CSS",
};

const CODE = new Set(Object.keys(LANGS).filter((e) => ![".html", ".css", ".scss", ".sql"].includes(e)));

const MANIFESTS: Record<string, string> = {
  "package.json": "npm", "pyproject.toml": "python", "requirements.txt": "python", "setup.py": "python",
  "go.mod": "go", "Cargo.toml": "cargo", "pom.xml": "maven", "build.gradle": "gradle",
  "build.gradle.kts": "gradle", "Gemfile": "ruby", "composer.json": "php", "Dockerfile": "docker",
  "docker-compose.yml": "compose", "docker-compose.yaml": "compose", "compose.yml": "compose",
  "compose.yaml": "compose", "serverless.yml": "serverless", "Procfile": "procfile",
};

const ENTRY = /^(main|index|server|app|worker|cli|program|handler|lambda)\.[a-z]+$/i;

export interface Hit {
  file: string;
  line: number;
}
export interface Manifest {
  path: string;
  kind: string;
  name?: string;
  dependencies?: string[];
  scripts?: Record<string, string>;
}
export interface Route extends Hit {
  method: string;
  path: string;
}
export interface QueueUse extends Hit {
  name: string;
  op: "publish" | "consume" | "declare";
}
export interface DbUse extends Hit {
  kind: "sql" | "client";
  /** The table (SQL) or client (pg, mongoose, prisma, ...). */
  name: string;
  op?: string;
}
export interface CrossCall extends Hit {
  url: string;
  host?: string;
  /** The other source this call goes to, when its host or env name matches a source id. */
  target?: string;
}
export interface DocEntry {
  path: string;
  title?: string;
  kind: "prd" | "sdd" | "tdd" | "pbi" | "openspec-spec" | "openspec-change" | "readme" | "md";
  mermaid: number;
  bytes: number;
}
export interface DiagramNode {
  id: string;
  label: string;
}
export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}
export interface Diagram {
  path: string;
  format: "mermaid" | "drawio";
  type: "flowchart" | "sequence" | "other";
  /** For draw.io files with more than one page. */
  page?: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Sequence diagrams: the participants and messages, in order. */
  participants?: string[];
  messages?: { from: string; to: string; text: string }[];
}
export interface ToRead {
  path: string;
  bytes: number;
  /** Miro CSVs: the header row, so the AI knows the columns. */
  columns?: string[];
}

export interface ScanResult {
  kind: SourceKind;
  files: number;
  bytes_read: number;
  truncated: boolean;
  skipped: { too_big: number; over_limit: number; dirs: string[] };
  tree: string[];
  languages: Record<string, number>;
  manifests: Manifest[];
  entry_points: string[];
  http_routes: Route[];
  queues: QueueUse[];
  db: DbUse[];
  cross_repo_calls: CrossCall[];
  docs: DocEntry[];
  openspec: { specs: string[]; changes: string[] };
  diagrams: Diagram[];
  images: ToRead[];
  pdfs: ToRead[];
  miro_csv: ToRead[];
}

interface FileInfo {
  rel: string;
  abs: string;
  size: number;
}

/** Walk a folder breadth-first, without following symlinks, within the limits. */
async function walk(root: string, lim: ScanLimits, out: ScanResult): Promise<FileInfo[]> {
  const files: FileInfo[] = [];
  let queue: { rel: string; depth: number }[] = [{ rel: "", depth: 0 }];
  while (queue.length) {
    const next: typeof queue = [];
    for (const dir of queue) {
      let names: string[];
      try {
        names = (await readdir(join(root, dir.rel))).sort();
      } catch {
        continue;
      }
      for (const name of names) {
        const rel = dir.rel ? `${dir.rel}/${name}` : name;
        const st = await lstat(join(root, rel)).catch(() => null);
        if (!st || st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          if (SKIP_DIRS.has(name) || dir.depth + 1 > lim.maxDepth) {
            if (out.skipped.dirs.length < 50) out.skipped.dirs.push(rel);
            continue;
          }
          next.push({ rel, depth: dir.depth + 1 });
        } else if (st.isFile()) {
          if (files.length >= lim.maxFiles) {
            out.skipped.over_limit++;
            out.truncated = true;
            continue;
          }
          files.push({ rel, abs: join(root, rel), size: st.size });
        }
      }
    }
    queue = next;
  }
  return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

const push = <T>(list: T[], item: T, lim: ScanLimits, out: ScanResult) => {
  if (list.length < lim.maxHits) list.push(item);
  else out.truncated = true;
};

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

// ---- Code ------------------------------------------------------------------

const ROUTE_PATTERNS: RegExp[] = [
  // Express, Fastify, Hono, Koa-router: app.get("/x", ...), router.post('/x'
  /\b(?:app|router|server|api|route[rs]?|fastify|hono)\s*\.\s*(get|post|put|patch|delete|options|head|all)\s*\(\s*["'`]([^"'`]+)["'`]/gi,
  // Python: @app.get("/x"), @router.post("/x")
  /@\s*(?:app|router|api|bp|blueprint)\s*\.\s*(get|post|put|patch|delete)\s*\(\s*["']([^"']+)["']/gi,
  // Spring: @GetMapping("/x")
  /@(Get|Post|Put|Patch|Delete)Mapping\s*\(\s*(?:value\s*=\s*)?["']([^"']+)["']/g,
  // ASP.NET minimal APIs: app.MapGet("/x"
  /\.Map(Get|Post|Put|Patch|Delete)\s*\(\s*"([^"]+)"/g,
  // Go: http.HandleFunc("/x", r.HandleFunc("/x"
  /\b(?:http|mux|r|router)\s*\.\s*(Handle(?:Func)?)\s*\(\s*"([^"]+)"/g,
];
// A small route table: route("GET", "/x", ...), on('POST', '/x' ...), handle("GET", "/x"
const ROUTE_TABLE = /\b(?:route|addRoute|on|handle|register)\s*\(\s*["'](GET|POST|PUT|PATCH|DELETE)["']\s*,\s*["'`](\/[^"'`]*)["'`]/g;
// Flask: @app.route("/x", methods=["POST"])
const FLASK = /@\s*(?:app|bp|blueprint)\s*\.\s*route\s*\(\s*["']([^"']+)["'](?:[^)]*methods\s*=\s*\[([^\]]*)\])?/g;
// A plain node:http server: `if (req.method === "POST" && url === "/orders")`, either order.
const NODE_HTTP = [
  /method\s*===?\s*["'](GET|POST|PUT|PATCH|DELETE)["'][^\n]{0,80}?(?:url|pathname|path)\s*===?\s*["'](\/[^"']*)["']/g,
  /(?:url|pathname|path)\s*===?\s*["'](\/[^"']*)["'][^\n]{0,80}?method\s*===?\s*["'](GET|POST|PUT|PATCH|DELETE)["']/g,
];

const QUEUE_PATTERNS: { re: RegExp; op: QueueUse["op"] }[] = [
  { re: /\.\s*(?:publish|sendToQueue|send|enqueue|produce|add|emit|sendMessage|lpush|rpush|xadd)\s*\(\s*["'`]([\w.:/-]+)["'`]/g, op: "publish" },
  { re: /\.\s*(?:consume|subscribe|process|on[A-Z]\w*|listen|receive|brpop|blpop|xreadgroup)\s*\(\s*["'`]([\w.:/-]+)["'`]/g, op: "consume" },
  { re: /new\s+(?:Queue|Topic|Exchange)\s*\(\s*["'`]([\w.:/-]+)["'`]/g, op: "declare" },
  { re: /new\s+(?:Worker|Consumer)\s*\(\s*["'`]([\w.:/-]+)["'`]/g, op: "consume" },
  { re: /\b(?:assertQueue|assertExchange|createQueue|declare_queue|queue_declare)\s*\(\s*["'`]([\w.:/-]+)["'`]/g, op: "declare" },
  { re: /\b(?:QueueUrl|queueUrl|queue_url|TopicArn|topic)\s*[:=]\s*["'`]([\w.:/-]+)["'`]/g, op: "publish" },
];
// Calls that only look like queue calls when the receiver says so (`.send` / `.add` are common words).
const QUEUE_RECEIVER = /(queue|bus|channel|broker|producer|consumer|publisher|subscriber|topic|sqs|sns|kafka|amqp|rabbit|redis|nats|pubsub|events?|mq|jobs?)\w*\s*$/i;

const DB_CLIENTS: [RegExp, string][] = [
  [/from\s+["'](pg|postgres|mysql2?|sqlite3?|better-sqlite3|mongodb|mongoose|redis|ioredis|@prisma\/client|knex|typeorm|sequelize|drizzle-orm|kysely)["']|require\(\s*["'](pg|postgres|mysql2?|sqlite3?|better-sqlite3|mongodb|mongoose|redis|ioredis|@prisma\/client|knex|typeorm|sequelize)["']\s*\)/g, ""],
  [/^\s*(?:import|from)\s+(psycopg2?|sqlalchemy|pymongo|redis|sqlite3|asyncpg|django\.db)\b/gm, ""],
  [/"(database\/sql|gorm\.io\/gorm|github\.com\/lib\/pq|github\.com\/jackc\/pgx[^"]*)"/g, ""],
];
const SQL = /\b(SELECT\b[\s\S]{0,200}?\bFROM|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?)\s+["`]?([A-Za-z_][\w.]*)["`]?/g;
const ORM = /\b(?:prisma|db|knex)\s*(?:\.\s*([a-z]\w*)\s*\.\s*(findMany|findUnique|findFirst|create|update|delete|upsert)\b|\(\s*["']([a-z_]\w*)["']\s*\))/g;
const MODEL = /\bmongoose\.model\s*\(\s*["'](\w+)["']|\bcollection\s*\(\s*["'](\w+)["']\s*\)/g;

const URL_LIT = /["'`](https?:\/\/[^"'`\s$]+|https?:\/\/\$\{[^}]+\}[^"'`\s]*)["'`]/g;
const ENV_URL = /(?:process\.env\.|os\.environ\[["']|os\.getenv\(\s*["']|Environment\.GetEnvironmentVariable\(\s*")([A-Z][A-Z0-9_]*_(?:URL|HOST|BASE|ENDPOINT|ADDR|SERVICE))/g;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|example\.com|www\.w3\.org|schemas\.)/;

function scanCode(rel: string, text: string, lim: ScanLimits, out: ScanResult, others: string[]): void {
  for (const re of ROUTE_PATTERNS)
    for (const m of text.matchAll(re)) {
      const method = /^handle/i.test(m[1]!) ? "ANY" : m[1]!.toUpperCase();
      push(out.http_routes, { method, path: m[2]!, file: rel, line: lineOf(text, m.index) }, lim, out);
    }
  for (const m of text.matchAll(ROUTE_TABLE))
    push(out.http_routes, { method: m[1]!, path: m[2]!, file: rel, line: lineOf(text, m.index) }, lim, out);
  for (const m of text.matchAll(FLASK)) {
    const methods = m[2] ? [...m[2].matchAll(/["'](\w+)["']/g)].map((x) => x[1]!.toUpperCase()) : ["GET"];
    for (const method of methods) push(out.http_routes, { method, path: m[1]!, file: rel, line: lineOf(text, m.index) }, lim, out);
  }
  NODE_HTTP.forEach((re, i) => {
    for (const m of text.matchAll(re)) {
      const [method, path] = i === 0 ? [m[1]!, m[2]!] : [m[2]!, m[1]!];
      push(out.http_routes, { method, path, file: rel, line: lineOf(text, m.index) }, lim, out);
    }
  });

  for (const { re, op } of QUEUE_PATTERNS)
    for (const m of text.matchAll(re)) {
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      if (re === QUEUE_PATTERNS[0]!.re || re === QUEUE_PATTERNS[1]!.re) {
        const verb = /\.\s*(\w+)/.exec(m[0])![1]!;
        const always = /^(publish|sendToQueue|enqueue|produce|consume|subscribe|sendMessage|lpush|rpush|xadd|brpop|blpop|xreadgroup)$/.test(verb);
        if (!always && !QUEUE_RECEIVER.test(before)) continue;
      }
      push(out.queues, { name: m[1]!, op, file: rel, line: lineOf(text, m.index) }, lim, out);
    }

  for (const [re] of DB_CLIENTS)
    for (const m of text.matchAll(re)) {
      const name = m.slice(1).find(Boolean)!;
      push(out.db, { kind: "client", name, file: rel, line: lineOf(text, m.index) }, lim, out);
    }
  for (const m of text.matchAll(SQL)) {
    const op = m[1]!.split(/\s+/)[0]!.toUpperCase();
    push(out.db, { kind: "sql", name: m[2]!, op, file: rel, line: lineOf(text, m.index) }, lim, out);
  }
  for (const m of text.matchAll(ORM)) {
    const name = m[1] ?? m[3];
    if (name) push(out.db, { kind: "sql", name, op: m[2] ?? "query", file: rel, line: lineOf(text, m.index) }, lim, out);
  }
  for (const m of text.matchAll(MODEL)) push(out.db, { kind: "sql", name: (m[1] ?? m[2])!, op: "model", file: rel, line: lineOf(text, m.index) }, lim, out);

  const target = (s: string) => others.find((o) => s.toLowerCase().replace(/[_-]/g, "").includes(o.toLowerCase().replace(/[_-]/g, "")));
  for (const m of text.matchAll(URL_LIT)) {
    const url = m[1]!;
    const host = /^https?:\/\/([^/:?#]+)/.exec(url)?.[1];
    if (host && LOCAL_HOST.test(host) && !/:\d+/.test(url)) continue;
    if (host && /^(github\.com|npmjs|registry|json-schema|spatialthinking|reactflow|mermaid)/.test(host)) continue;
    const t = host ? target(host) : undefined;
    push(out.cross_repo_calls, { url, ...(host ? { host } : {}), ...(t ? { target: t } : {}), file: rel, line: lineOf(text, m.index) }, lim, out);
  }
  for (const m of text.matchAll(ENV_URL)) {
    const t = target(m[1]!.replace(/_(URL|HOST|BASE|ENDPOINT|ADDR|SERVICE)$/, ""));
    push(out.cross_repo_calls, { url: `$${m[1]}`, ...(t ? { target: t } : {}), file: rel, line: lineOf(text, m.index) }, lim, out);
  }
}

function readManifest(rel: string, kind: string, text: string): Manifest {
  const m: Manifest = { path: rel, kind };
  try {
    if (kind === "npm" || kind === "php") {
      const j = JSON.parse(text) as { name?: string; dependencies?: object; require?: object; scripts?: Record<string, string> };
      if (j.name) m.name = j.name;
      const deps = Object.keys(j.dependencies ?? j.require ?? {});
      if (deps.length) m.dependencies = deps.slice(0, 100);
      if (j.scripts) m.scripts = Object.fromEntries(Object.entries(j.scripts).slice(0, 30));
    } else if (kind === "go") {
      m.name = /^module\s+(\S+)/m.exec(text)?.[1];
      m.dependencies = [...text.matchAll(/^\s+([\w.\-/]+)\s+v[\d.]/gm)].map((x) => x[1]!).slice(0, 100);
    } else if (kind === "python" || kind === "cargo") {
      m.name = /^name\s*=\s*["']([^"']+)["']/m.exec(text)?.[1];
      if (basename(rel) === "requirements.txt")
        m.dependencies = text.split("\n").map((l) => l.trim().split(/[=<>~!\s[;]/)[0]!).filter((l) => l && !l.startsWith("#")).slice(0, 100);
    } else if (kind === "compose") {
      const services = /^services:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(text)?.[1] ?? "";
      m.dependencies = [...services.matchAll(/^ {2}([\w.-]+):\s*$/gm)].map((x) => x[1]!);
    }
  } catch {
    // A broken manifest is still listed.
  }
  if (m.name === undefined) delete m.name;
  if (m.dependencies && !m.dependencies.length) delete m.dependencies;
  return m;
}

function entryPoints(files: FileInfo[], manifests: Manifest[], texts: Map<string, string>): string[] {
  const out = new Set<string>();
  for (const m of manifests) {
    const dir = m.path.includes("/") ? m.path.slice(0, m.path.lastIndexOf("/") + 1) : "";
    if (m.kind === "npm") {
      try {
        const j = JSON.parse(texts.get(m.path) ?? "{}") as { main?: string; bin?: string | Record<string, string> };
        if (j.main) out.add(`${dir}${j.main.replace(/^\.\//, "")}`);
        for (const b of typeof j.bin === "string" ? [j.bin] : Object.values(j.bin ?? {})) out.add(`${dir}${b.replace(/^\.\//, "")}`);
      } catch {
        // skip
      }
      const start = m.scripts?.start ?? m.scripts?.dev;
      const f = start && /\b(?:node|tsx|ts-node|bun|deno run)\s+(\S+\.[cm]?[jt]s)/.exec(start)?.[1];
      if (f) out.add(`${dir}${f.replace(/^\.\//, "")}`);
    }
    if (m.kind === "docker") {
      const cmd = /^(?:CMD|ENTRYPOINT)\s+(.+)$/m.exec(texts.get(m.path) ?? "")?.[1];
      if (cmd) out.add(`${m.path}: ${cmd.trim()}`);
    }
  }
  for (const f of files) {
    const depth = f.rel.split("/").length;
    if (ENTRY.test(basename(f.rel)) && CODE.has(extname(f.rel)) && (depth === 1 || (depth <= 3 && /^(src|cmd|app|lib)\//.test(f.rel)))) out.add(f.rel);
    if (/\bif\s+__name__\s*==\s*["']__main__["']/.test(texts.get(f.rel) ?? "")) out.add(f.rel);
    if (/^func\s+main\s*\(\s*\)/m.test(texts.get(f.rel) ?? "") && f.rel.endsWith(".go")) out.add(f.rel);
  }
  return [...out].sort();
}

// ---- Docs ------------------------------------------------------------------

function docKind(rel: string, title: string | undefined): DocEntry["kind"] {
  if (/(^|\/)openspec\/specs\//.test(rel)) return "openspec-spec";
  if (/(^|\/)openspec\/changes\//.test(rel)) return "openspec-change";
  const s = `${basename(rel)} ${title ?? ""}`.toLowerCase();
  if (/\bprd\b|product requirement/.test(s)) return "prd";
  if (/\bsdd\b|system design|software design/.test(s)) return "sdd";
  if (/\btdd\b|technical design/.test(s)) return "tdd";
  if (/\bpbi\b|pbi[-_ ]?\d|backlog item|user story|\bstory\b/.test(s) || /(^|\/)(pbis?|stories|backlog)\//i.test(rel)) return "pbi";
  if (/^readme\.md$/i.test(basename(rel))) return "readme";
  return "md";
}

// ---- Diagrams --------------------------------------------------------------

/** A Mermaid sequenceDiagram: participants (in order of first use) and messages. */
export function parseSequence(code: string): { participants: string[]; messages: { from: string; to: string; text: string }[] } | null {
  const lines = code.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  if (!/^sequenceDiagram\b/.test(lines[0] ?? "")) return null;
  const alias = new Map<string, string>();
  const participants: string[] = [];
  const add = (id: string) => {
    const name = alias.get(id) ?? id;
    if (!participants.includes(name)) participants.push(name);
    return name;
  };
  const messages: { from: string; to: string; text: string }[] = [];
  for (const l of lines.slice(1)) {
    const p = /^(?:participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/.exec(l);
    if (p) {
      if (p[2]) alias.set(p[1]!, p[2].trim());
      add(p[1]!);
      continue;
    }
    const m = /^([^\s:>-]+?)\s*(-{1,2}>>|-{1,2}>|-{1,2}x|-{1,2}\))[+-]?\s*([^\s:]+)\s*:\s*(.*)$/.exec(l);
    if (m) messages.push({ from: add(m[1]!), to: add(m[3]!), text: m[4]!.trim() });
  }
  return { participants, messages };
}

function mermaidDiagram(path: string, code: string): Diagram {
  const flow = parseFlowchart(code);
  if (flow) return { path, format: "mermaid", type: "flowchart", nodes: flow.nodes, edges: flow.edges };
  const seq = parseSequence(code);
  if (seq)
    return {
      path,
      format: "mermaid",
      type: "sequence",
      nodes: seq.participants.map((p) => ({ id: p, label: p })),
      edges: seq.messages.map((m) => ({ from: m.from, to: m.to, label: m.text })),
      participants: seq.participants,
      messages: seq.messages,
    };
  return { path, format: "mermaid", type: "other", nodes: [], edges: [] };
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

/** Labels in draw.io are often HTML; keep the text. */
const plain = (s: string) =>
  decodeXml(decodeXml(s).replace(/&lt;br\s*\/?&gt;|<br\s*\/?>/gi, " ").replace(/&lt;[^&]*?&gt;|<[^>]+>/g, ""))
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** One draw.io page's model: vertices become nodes, edges edges (labels from value). */
function drawioModel(path: string, xml: string, page?: string): Diagram {
  const d: Diagram = { path, format: "drawio", type: "flowchart", ...(page ? { page } : {}), nodes: [], edges: [] };
  const labels = new Map<string, string>();
  const edges: (DiagramEdge & { id: string })[] = [];
  const edgeLabels: { parent: string; value: string }[] = [];
  // A cell is <mxCell .../> or <mxCell ...>...</mxCell>; <object label=".."><mxCell/></object> wraps some.
  const cell = /<(?:object|UserObject)\b([^>]*)>\s*<mxCell\b([^>]*?)\/?>|<mxCell\b([^>]*?)\/?>/g;
  for (const m of xml.matchAll(cell)) {
    const wrap = m[1];
    const tag = m[2] ?? m[3] ?? "";
    const id = (wrap ? attr(wrap, "id") : undefined) ?? attr(tag, "id");
    if (!id) continue;
    const value = plain((wrap ? attr(wrap, "label") : undefined) ?? attr(tag, "value") ?? "");
    if (/\svertex="1"/.test(tag)) {
      if (/edgeLabel/.test(attr(tag, "style") ?? "")) {
        edgeLabels.push({ parent: attr(tag, "parent") ?? "", value });
        continue;
      }
      labels.set(id, value);
      if (value) d.nodes.push({ id, label: value });
    } else if (/\sedge="1"/.test(tag)) {
      const from = attr(tag, "source");
      const to = attr(tag, "target");
      labels.set(id, value);
      if (from && to) edges.push({ id, from, to, ...(value ? { label: value } : {}) });
    }
  }
  for (const l of edgeLabels) {
    const e = edges.find((x) => x.id === l.parent);
    if (e && l.value && !e.label) e.label = l.value;
  }
  // Edges between vertices only (an edge to an edge or a group is skipped).
  const ids = new Set(d.nodes.map((n) => n.id));
  d.edges = edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map(({ id: _id, ...e }) => e);
  return d;
}

/** draw.io XML: plain or compressed (deflate + base64 + URI) pages. */
export function parseDrawio(path: string, xml: string): Diagram[] {
  const pages = [...xml.matchAll(/<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/g)];
  if (!pages.length) return xml.includes("<mxGraphModel") ? [drawioModel(path, xml)] : [];
  const out: Diagram[] = [];
  for (const p of pages) {
    const name = attr(p[1]!, "name");
    let body = p[2]!.trim();
    if (!body.includes("<mxGraphModel")) {
      try {
        body = decodeURIComponent(inflateRawSync(Buffer.from(body, "base64")).toString("utf8"));
      } catch {
        continue;
      }
    }
    out.push(drawioModel(path, body, pages.length > 1 ? name : undefined));
  }
  return out;
}

// ---- The scan ----------------------------------------------------------------

const IMAGE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

/**
 * Scan one source. `others` are the ids of the project's other sources, so a
 * call to `http://worker:8080` or `$WORKER_URL` can be matched to them.
 */
export async function scanSource(abs: string, kind: SourceKind, others: string[] = [], limits: Partial<ScanLimits> = {}): Promise<ScanResult> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  if (!(await lstat(abs).catch(() => null))?.isDirectory()) throw new UserError(`${abs} is not a folder (moved or not mounted?)`);
  const out: ScanResult = {
    kind, files: 0, bytes_read: 0, truncated: false, skipped: { too_big: 0, over_limit: 0, dirs: [] }, tree: [],
    languages: {}, manifests: [], entry_points: [], http_routes: [], queues: [], db: [], cross_repo_calls: [],
    docs: [], openspec: { specs: [], changes: [] }, diagrams: [], images: [], pdfs: [], miro_csv: [],
  };
  const files = await walk(abs, lim, out);
  out.files = files.length;
  out.tree = files.slice(0, lim.maxTree).map((f) => f.rel);
  if (files.length > lim.maxTree) out.truncated = true;

  const texts = new Map<string, string>();
  const read = async (f: FileInfo): Promise<string | undefined> => {
    if (texts.has(f.rel)) return texts.get(f.rel);
    if (f.size > lim.maxFileBytes) {
      out.skipped.too_big++;
      out.truncated = true;
      return undefined;
    }
    if (out.bytes_read + f.size > lim.maxTotalBytes) {
      out.skipped.over_limit++;
      out.truncated = true;
      return undefined;
    }
    const t = await readFile(f.abs, "utf8").catch(() => undefined);
    if (t !== undefined) {
      out.bytes_read += f.size;
      texts.set(f.rel, t);
    }
    return t;
  };

  for (const f of files) {
    const ext = extname(f.rel).toLowerCase();
    const name = basename(f.rel);
    if (LANGS[ext]) out.languages[LANGS[ext]!] = (out.languages[LANGS[ext]!] ?? 0) + 1;

    // Anything can be a manifest, a doc or a diagram, whatever the source kind.
    const mk = MANIFESTS[name] ?? (/\.csproj$/.test(name) ? "dotnet" : undefined);
    if (mk && kind === "repo") {
      const t = await read(f);
      push(out.manifests, t === undefined ? { path: f.rel, kind: mk } : readManifest(f.rel, mk, t), lim, out);
    }
    if (kind === "repo" && CODE.has(ext) && !/\.(test|spec)\.[a-z]+$|(^|\/)(test|tests|__tests__)\//.test(f.rel)) {
      const t = await read(f);
      if (t !== undefined) scanCode(f.rel, t, lim, out, others);
    }
    if (ext === ".md" && (kind !== "repo" || /(^|\/)(docs?|openspec)\//.test(f.rel) || !f.rel.includes("/"))) {
      const t = await read(f);
      const title = t ? /^#\s+(.+)$/m.exec(t)?.[1]?.trim() : undefined;
      const blocks = t ? mermaidBlocks(t) : [];
      push(out.docs, { path: f.rel, ...(title ? { title } : {}), kind: docKind(f.rel, title), mermaid: blocks.length, bytes: f.size }, lim, out);
      if (/(^|\/)openspec\/specs\/[^/]+\/spec\.md$/.test(f.rel)) out.openspec.specs.push(f.rel);
      const ch = /(^|\/)(openspec\/changes\/(?:archive\/)?[^/]+)\/proposal\.md$/.exec(f.rel);
      if (ch) out.openspec.changes.push(ch[2]!);
      if (kind === "diagrams" && t) blocks.forEach((b) => push(out.diagrams, mermaidDiagram(`${f.rel}#${b.index}`, b.code), lim, out));
    }
    if (ext === ".mmd" || ext === ".mermaid") {
      const t = await read(f);
      if (t !== undefined) push(out.diagrams, mermaidDiagram(f.rel, t), lim, out);
    }
    if (ext === ".drawio" || name.endsWith(".drawio.xml") || (ext === ".xml" && kind === "diagrams")) {
      const t = await read(f);
      if (t !== undefined) for (const d of parseDrawio(f.rel, t)) push(out.diagrams, d, lim, out);
    }
    if (IMAGE.test(name) && name.toLowerCase() !== "favicon.ico" && (kind !== "repo" || /(^|\/)(docs?|diagrams?)\//.test(f.rel)))
      push(out.images, { path: f.rel, bytes: f.size }, lim, out);
    if (ext === ".pdf") push(out.pdfs, { path: f.rel, bytes: f.size }, lim, out);
    if (ext === ".csv" && (kind === "diagrams" || /miro/i.test(f.rel))) {
      const t = f.size <= lim.maxFileBytes ? await read(f) : undefined;
      const header = t?.split(/\r?\n/)[0];
      const columns = header ? header.split(",").map((c) => c.trim().replace(/^"|"$/g, "")) : undefined;
      push(out.miro_csv, { path: f.rel, bytes: f.size, ...(columns ? { columns } : {}) }, lim, out);
    }
  }
  out.entry_points = kind === "repo" ? entryPoints(files, out.manifests, texts) : [];
  return out;
}

/** Leave out empty lists, so the AI reads only what was found. */
export function compactScan(r: ScanResult): Partial<ScanResult> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (Array.isArray(v) && v.length === 0) continue;
    if (k === "openspec" && !r.openspec.specs.length && !r.openspec.changes.length) continue;
    if (k === "languages" && !Object.keys(r.languages).length) continue;
    if (k === "skipped" && !r.skipped.too_big && !r.skipped.over_limit && !r.skipped.dirs.length) continue;
    o[k] = v;
  }
  return o as Partial<ScanResult>;
}
