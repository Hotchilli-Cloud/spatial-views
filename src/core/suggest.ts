import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { UserError } from "./errors.js";

/**
 * suggest_sources (PRD §9.2 pre-audit, related repos): which other repos does
 * this source point at? Read-only. Only files inside the source are read
 * (size-capped, symlinks not followed). The other folders are found by
 * listing the folders that hold the project's sources: their names are
 * compared, nothing inside them is ever opened, stat'ed or listed.
 */

export interface Evidence {
  file: string;
  line: number;
  text: string;
}

export interface Suggestion {
  name: string;
  evidence: Evidence[];
  /** Sibling folders of the project's sources whose name matches. */
  candidate_paths: string[];
}

export interface SuggestLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxDepth: number;
  /** Evidence kept per name. */
  maxEvidence: number;
}

export const SUGGEST_LIMITS: SuggestLimits = {
  maxFiles: 5000,
  maxFileBytes: 256 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxDepth: 12,
  maxEvidence: 10,
};

const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", "coverage", "vendor", "target",
  "__pycache__", ".venv", "venv", ".tox", ".idea", ".vscode", "bin", "obj",
]);

const CODE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|rb|php|scala|swift|sh|ps1|env|ini|toml|properties|conf|cfg)$/i;
const YAML = /\.ya?ml$/i;
const MD = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i;
const MANIFEST = new Set(["package.json", "go.mod", "Cargo.toml", "pyproject.toml", "requirements.txt", "composer.json", "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile"]);

/** Names that are infrastructure or the web, not another repo of ours. */
const NOT_A_REPO = new Set([
  "localhost", "www", "http", "https", "database", "db", "amqp", "rabbit", "rabbitmq", "redis", "postgres", "postgresql",
  "pg", "mysql", "mongo", "mongodb", "kafka", "nats", "sqs", "sns", "s3", "smtp", "sentry", "elastic", "elasticsearch",
  "memcached", "minio", "public", "base", "env", "node", "npm", "github", "gitlab", "bitbucket", "example", "test", "tests",
  "src", "lib", "app", "main", "master", "origin", "upstream", "default", "latest", "proxy", "host", "port", "url",
]);
const PUBLIC_HOST = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|npmjs\.(?:com|org)|registry\.\w+|w3\.org|json-schema\.org|example\.(?:com|org|net)|googleapis\.com|amazonaws\.com|microsoft\.com|mozilla\.org|schema\.org|cloudflare\.com|stripe\.com|apple\.com|google\.com|spatialthinking\.ai|reactflow\.dev|mermaid\.js\.org)$/i;
const IP = /^\d+\.\d+\.\d+\.\d+$|^\[/;

interface FileInfo {
  rel: string;
  abs: string;
  size: number;
}

/** Lower case, words split on anything that is not a letter or a digit. */
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const norm = (s: string) => words(s).join("-");

/**
 * A folder matches a name when one's words end the other's: `worker` matches
 * `shop-worker`, `@acme/billing` matches `billing`. A name of one short word
 * must match exactly.
 */
export function nameMatches(name: string, folder: string): boolean {
  const a = words(name);
  const b = words(folder);
  if (!a.length || !b.length) return false;
  if (a.join("-") === b.join("-")) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.join("").length < 4) return false;
  return long.slice(long.length - short.length).join("-") === short.join("-") || long.slice(0, short.length).join("-") === short.join("-");
}

async function walk(root: string, lim: SuggestLimits): Promise<FileInfo[]> {
  const files: FileInfo[] = [];
  let queue = [{ rel: "", depth: 0 }];
  while (queue.length && files.length < lim.maxFiles) {
    const next: typeof queue = [];
    for (const dir of queue) {
      const names = (await readdir(join(root, dir.rel)).catch(() => [] as string[])).sort();
      for (const name of names) {
        const rel = dir.rel ? `${dir.rel}/${name}` : name;
        const st = await lstat(join(root, rel)).catch(() => null);
        if (!st || st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          if (!SKIP_DIRS.has(name) && dir.depth + 1 <= lim.maxDepth) next.push({ rel, depth: dir.depth + 1 });
        } else if (st.isFile() && files.length < lim.maxFiles) files.push({ rel, abs: join(root, rel), size: st.size });
      }
    }
    queue = next;
  }
  return files;
}

/** The sub-folders of each folder, by listing only (symlinks and dot-folders left out). */
export async function siblingFolders(parents: readonly string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const p of new Set(parents)) {
    const entries = await readdir(p, { withFileTypes: true }).catch(() => []);
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".")) out.add(join(p, e.name));
  }
  return [...out].sort();
}

class Found {
  readonly by = new Map<string, Evidence[]>();
  constructor(private readonly max: number) {}
  add(name: string, file: string, line: number, text: string): void {
    const n = norm(name);
    if (!n || n.length < 2 || NOT_A_REPO.has(n)) return;
    const list = this.by.get(n) ?? [];
    if (!list.some((e) => e.file === file && e.line === line) && list.length < this.max) list.push({ file, line, text: text.trim().slice(0, 200) });
    this.by.set(n, list);
  }
}

const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;
const lineText = (lines: string[], n: number) => lines[n - 1] ?? "";

/** The repo name in a git URL: git@github.com:acme/billing.git, https://host/acme/billing. */
export function repoFromUrl(url: string): string | undefined {
  const m = /[/:]([^/:]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m?.[1] && !/^[\d.]+$/.test(m[1]) ? m[1] : undefined;
}

/** The service a host names: `web` in http://web:8080, `billing` in billing.internal.acme.io. */
function hostName(host: string): string | undefined {
  if (IP.test(host) || PUBLIC_HOST.test(host) || /^(localhost|0\.0\.0\.0)$/i.test(host)) return undefined;
  return host.split(".")[0];
}

const ENV_SERVICE = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*?)_(?:BASE_URL|API_URL|SERVICE_URL|URL|HOST|ENDPOINT|ADDR|SERVICE)\b/g;
const URL_LIT = /\b(?:https?|wss?|grpc):\/\/([A-Za-z0-9_.-]+)(?::\d+)?/g;
const QUEUE_CALL = /\b(?:publish|sendToQueue|enqueue|produce|consume|subscribe|sendMessage|assertQueue|assertExchange|bindQueue|createQueue|queue_declare|declare_queue|basic_publish|basic_consume|xadd|lpush|rpush|brpop|blpop)\s*\(\s*(?:[^,()]*?,\s*)?["'`]([\w.:/-]+)["'`]/g;
const QUEUE_KEY = /\b(?:queue|queueName|queue_name|topic|topicName|topic_name|exchange|routingKey|routing_key|QueueUrl|TopicArn|channel)\s*[:=]\s*["'`]([\w.:/-]+)["'`]/g;
const NEW_QUEUE = /new\s+(?:Queue|Worker|Topic|Exchange|Consumer|Producer)\s*\(\s*["'`]([\w.:/-]+)["'`]/g;

/** Read evidence of other repos in one source. `self` are names that mean this project's own sources. */
export async function findRelated(
  root: string,
  opts: {
    /** The names of the project's sources (ids, names, folder names): never suggested. */
    self: readonly string[];
    /** Sibling folders of the project's sources that are not sources themselves. */
    siblings: readonly string[];
    limits?: Partial<SuggestLimits>;
  },
): Promise<Suggestion[]> {
  const lim = { ...SUGGEST_LIMITS, ...opts.limits };
  if (!(await lstat(root).catch(() => null))?.isDirectory()) throw new UserError(`${root} is not a folder (moved or not mounted?)`);
  const found = new Found(lim.maxEvidence);
  /** Queue and topic names: only kept when a word in one is a sibling folder (order.created alone says nothing). */
  const queues: { name: string; file: string; line: number; text: string }[] = [];
  const siblingNames = opts.siblings.map((p) => basename(p));

  const files = await walk(root, lim);
  let total = 0;
  const read = async (f: FileInfo): Promise<string | undefined> => {
    if (f.size > lim.maxFileBytes || total + f.size > lim.maxTotalBytes) return undefined;
    const t = await readFile(f.abs, "utf8").catch(() => undefined);
    if (t !== undefined) total += f.size;
    return t;
  };

  // git: remotes and submodules. A remote naming another repo (a fork's upstream) counts; this repo's own does not.
  const gitConfig = await lstat(join(root, ".git", "config")).catch(() => null);
  if (gitConfig?.isFile() && gitConfig.size <= lim.maxFileBytes) {
    const t = await readFile(join(root, ".git", "config"), "utf8").catch(() => "");
    const lines = t.split("\n");
    for (const m of t.matchAll(/^\s*url\s*=\s*(\S+)/gm)) {
      const repo = repoFromUrl(m[1]!);
      const line = lineAt(t, m.index);
      const section = lines.slice(0, line).reverse().find((l) => /^\s*\[/.test(l)) ?? "";
      if (repo && /submodule/.test(section)) found.add(repo, ".git/config", line, lineText(lines, line));
      else if (repo && norm(repo) !== norm(basename(root))) found.add(repo, ".git/config", line, lineText(lines, line));
    }
  }

  for (const f of files) {
    const name = basename(f.rel);
    const isManifest = MANIFEST.has(name);
    const isCompose = /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/i.test(name);
    const isYaml = YAML.test(name);
    const isDoc = MD.test(name);
    const isCode = CODE.test(name) || name === "Dockerfile" || name.startsWith(".env.example");
    if (name === ".gitmodules" || isManifest || isYaml || isDoc || isCode) {
      if (/^\.env($|\.(?!example))/.test(name)) continue; // never secrets
      const t = await read(f);
      if (t === undefined) continue;
      const lines = t.split("\n");
      const at = (i: number) => {
        const line = lineAt(t, i);
        return [line, lineText(lines, line)] as const;
      };

      if (name === ".gitmodules") {
        for (const m of t.matchAll(/^\s*(?:path|url)\s*=\s*(\S+)/gm)) {
          const repo = /url/.test(m[0]) ? repoFromUrl(m[1]!) : basename(m[1]!);
          if (repo) found.add(repo, f.rel, ...at(m.index));
        }
        continue;
      }

      if (name === "package.json" || name === "composer.json") {
        try {
          const j = JSON.parse(t) as { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; peerDependencies?: Record<string, string>; require?: Record<string, string> };
          const own = j.name ?? "";
          const scope = /^(@[^/]+)\//.exec(own)?.[1];
          const ownPrefix = words(own.replace(/^@[^/]+\//, ""))[0];
          const deps = { ...j.dependencies, ...j.devDependencies, ...j.peerDependencies, ...j.require };
          for (const [dep, version] of Object.entries(deps)) {
            const local = /^(file|link|workspace|portal):/.test(version) || /^\.\.?\//.test(version);
            const sameScope = !!scope && dep.startsWith(`${scope}/`);
            const samePrefix = !!ownPrefix && ownPrefix.length >= 3 && words(dep.replace(/^@[^/]+\//, ""))[0] === ownPrefix && words(dep).length > 1;
            const sibling = siblingNames.some((s) => nameMatches(dep.replace(/^@[^/]+\//, ""), s));
            if (!(local || sameScope || samePrefix || sibling)) continue;
            const i = t.indexOf(`"${dep}"`);
            const short = local && /\//.test(version) ? basename(version.replace(/^\w+:/, "")) : dep.replace(/^@[^/]+\//, "");
            found.add(short, f.rel, ...at(Math.max(0, i)));
          }
        } catch {
          // a broken manifest says nothing
        }
        continue;
      }
      if (name === "go.mod") {
        for (const m of t.matchAll(/^\s*replace\s+\S+\s*=>\s*(\.\.?\/\S+)/gm)) found.add(basename(m[1]!), f.rel, ...at(m.index));
        continue;
      }

      if (isCompose) {
        const services = /^services:\s*$/m.exec(t);
        if (services) {
          const body = t.slice(services.index);
          for (const m of body.matchAll(/^ {2}([\w.-]+):\s*$/gm)) found.add(m[1]!, f.rel, ...at(services.index + m.index));
        }
        for (const m of t.matchAll(/^\s*(?:build|context):\s*["']?(\.\.\/[^\s"']+)/gm)) found.add(basename(m[1]!), f.rel, ...at(m.index));
      } else if (isYaml && /^kind:\s*(Service|Deployment|StatefulSet|Ingress|CronJob|Job)\b/m.test(t)) {
        // k8s: the metadata name of each object.
        for (const m of t.matchAll(/^metadata:\s*\n(?:[ \t]+.*\n)*?[ \t]+name:\s*["']?([\w.-]+)/gm)) {
          const i = m.index + m[0].lastIndexOf(m[1]!);
          found.add(m[1]!, f.rel, ...at(i));
        }
        for (const m of t.matchAll(/^\s*(?:serviceName|service):\s*["']?([\w.-]+)/gm)) found.add(m[1]!, f.rel, ...at(m.index));
      }

      if (isDoc) {
        // Docs that mention another repo: a repo URL, or a sibling folder named as a repo, service, app or package.
        for (const m of t.matchAll(/\b(?:github\.com|gitlab\.com|bitbucket\.org|dev\.azure\.com)[/:][\w.-]+\/(?:_git\/)?([\w.-]+)/g)) {
          const repo = m[1]!.replace(/\.git$/, "");
          if (norm(repo) !== norm(basename(root))) found.add(repo, f.rel, ...at(m.index));
        }
        for (const s of siblingNames) {
          if (s.length < 3 || opts.self.some((x) => norm(x) === norm(s))) continue;
          const e = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const re = new RegExp(`\`${e}\`|\\[${e}\\]\\(|\\b${e}\\s+(?:repo|repository|service|app|package|module|project)\\b|\\b(?:repo|repository|service)\\s+\`?${e}\\b|\\.\\./${e}\\b`, "gi");
          for (const m of t.matchAll(re)) found.add(s, f.rel, ...at(m.index));
        }
        continue;
      }

      // Code and config: base URLs, hostnames, env names, queues, and paths up into a sibling.
      for (const m of t.matchAll(URL_LIT)) {
        const n = hostName(m[1]!);
        if (n) found.add(n, f.rel, ...at(m.index));
      }
      for (const m of t.matchAll(ENV_SERVICE)) found.add(m[1]!, f.rel, ...at(m.index));
      for (const re of [QUEUE_CALL, QUEUE_KEY, NEW_QUEUE])
        for (const m of t.matchAll(re)) {
          const [line, text] = at(m.index);
          queues.push({ name: m[1]!, file: f.rel, line, text });
        }
      for (const m of t.matchAll(/["'`](?:\.\.\/)+([\w.-]+)\//g)) {
        const up = (m[0].match(/\.\.\//g) ?? []).length;
        const depth = f.rel.split("/").length - 1;
        if (up > depth) found.add(m[1]!, f.rel, ...at(m.index));
      }
    }
  }

  // A queue or topic name counts only when a word in it is a sibling folder: worker.orders -> worker.
  for (const q of queues)
    for (const s of siblingNames) {
      const sn = norm(s);
      if (sn.length >= 3 && `-${norm(q.name)}-`.includes(`-${sn}-`)) found.add(s, q.file, q.line, q.text);
    }

  const out: Suggestion[] = [];
  for (const [name, evidence] of found.by) {
    if (!evidence.length) continue;
    if (opts.self.some((s) => norm(s) === name)) continue;
    const candidate_paths = opts.siblings.filter((p) => nameMatches(name, basename(p)));
    out.push({ name, evidence, candidate_paths });
  }
  // Names with a folder first, then by how much points at them.
  return out.sort((a, b) => Number(!a.candidate_paths.length) - Number(!b.candidate_paths.length) || b.evidence.length - a.evidence.length || a.name.localeCompare(b.name));
}

/** The folders that hold the project's sources. */
export const parentsOf = (paths: readonly string[]) => [...new Set(paths.map((p) => dirname(resolve(p))))];
