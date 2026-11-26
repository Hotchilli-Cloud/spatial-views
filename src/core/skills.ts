import { readFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { experimental } from "./flags.js";

/**
 * The Skills (draw-system, gap-from-view, build-gap, and the M1 audit Skills
 * pre-audit, update-state, post-audit, and check-ui) are written once as
 * Claude Code skills (skills/claude/<name>/SKILL.md). The Cursor rules and the
 * Windsurf rules file are made from them, so the three never drift.
 */

export const SKILL_NAMES = ["draw-system", "gap-from-view", "build-gap", "pre-audit", "update-state", "post-audit", "check-ui"] as const;
export type SkillName = (typeof SKILL_NAMES)[number];

/** The Skills about Gaps: shipped only with SPATIAL_VIEWS_EXPERIMENTAL=1. */
export const EXPERIMENTAL_SKILLS: readonly SkillName[] = ["gap-from-view", "build-gap"];

/** The Skills served and installed: without the experimental flag, the Gap Skills are left out. */
export const skillNames = (exp = experimental()): SkillName[] => SKILL_NAMES.filter((n) => exp || !EXPERIMENTAL_SKILLS.includes(n));

const block = (tag: string) => new RegExp(`^[ \\t]*<!-- ${tag} -->[ \\t]*\\n([\\s\\S]*?)^[ \\t]*<!-- /${tag} -->[ \\t]*\\n`, "gm");
const BLOCK = block("experimental");
/** The text used instead when the flag is off. */
const DEFAULT = block("default");

/** Renumber each ordered list 1, 2, 3 ... (after a step was taken out). A heading or a plain line ends a list. */
function renumber(md: string): string {
  let n = 0;
  return md
    .split("\n")
    .map((line) => {
      const m = /^(\d+)\. /.exec(line);
      if (m) return `${++n}. ${line.slice(m[0].length)}`;
      if (line.trim() && !/^\s/.test(line)) n = 0;
      return line;
    })
    .join("\n");
}

/**
 * A SKILL.md as shipped. Parts between `<!-- experimental -->` and
 * `<!-- /experimental -->` (swim lanes, work splits, Gaps) are kept only with
 * the experimental flag; without it they go, and the steps are renumbered.
 * `description_experimental:` in the frontmatter replaces `description:` when the flag is on.
 */
export function skillText(md: string, exp = experimental()): string {
  // A Windows checkout may have CRLF line endings: the Skills ship with LF.
  md = md.replace(/\r\n/g, "\n");
  if (exp) {
    const m = /^description_experimental:\s*(.+)$/m.exec(md);
    let out = md.replace(BLOCK, "$1").replace(DEFAULT, "");
    if (m) out = out.replace(/^description:.*$/m, `description: ${m[1]}`);
    return out.replace(/^description_experimental:.*\n/m, "");
  }
  return renumber(md.replace(BLOCK, "").replace(DEFAULT, "$1").replace(/^description_experimental:.*\n/m, ""));
}

export interface Skill {
  name: string;
  description: string;
  body: string;
}

export function parseSkill(md: string): Skill {
  const m = /^---\n([\s\S]*?)\n---\n+([\s\S]*)$/.exec(md.replace(/\r\n/g, "\n"));
  if (!m) throw new Error("a skill needs --- frontmatter ---");
  const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, "m").exec(m[1]!)?.[1]?.trim() ?? "";
  return { name: field("name"), description: field("description"), body: m[2]!.trimEnd() + "\n" };
}

/** One SKILL.md as shipped (see skillText). */
export const readSkillFile = async (skillsDir: string, name: SkillName, exp = experimental()) =>
  skillText(await readFile(join(skillsDir, "claude", name, "SKILL.md"), "utf8"), exp);

export async function readSkills(skillsDir: string, exp = experimental()): Promise<Skill[]> {
  const out: Skill[] = [];
  for (const n of skillNames(exp)) out.push(parseSkill(await readSkillFile(skillsDir, n, exp)));
  return out;
}

/** A Cursor rule (.cursor/rules/<name>.mdc): applied by the agent when the description fits. */
export const cursorRule = (s: Skill) => `---\ndescription: ${JSON.stringify(s.description)}\nalwaysApply: false\n---\n\n${s.body}`;

/** One Windsurf rules file (.windsurf/rules/spatial-views.md) holding all three skills. */
/** The first line of every Skill: stop when the MCP tools are missing. */
export const NO_TOOLS =
  "> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server " +
  "(and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.";

export function windsurfRules(skills: readonly Skill[]): string {
  const gaps = skills.some((s) => s.name === "gap-from-view");
  const desc = gaps
    ? "Spatial Views: draw the system as Views (draw-system), scope a change as a Gap (gap-from-view), " +
      "build a Gap from get_context (build-gap), and audit a project of repos and docs (pre-audit, " +
      "update-state, post-audit), and check a built page against its View or spec (check-ui). Use for architecture, " +
      "Gaps, OpenSpec changes, get_context, audits and UI checks."
    : "Spatial Views: draw the system as Views (draw-system) and audit a project of repos and docs (pre-audit, " +
      "update-state, post-audit), and check a built page against its View or spec (check-ui). Use for architecture " +
      "diagrams, the docs pinned to them, audits and UI checks.";
  // Each skill's headings move down one level, under the file's own title.
  const parts = skills.map((s) => s.body.replace(/^(#{1,5}) /gm, "$1# "));
  return `---\ntrigger: model_decision\ndescription: ${JSON.stringify(desc)}\n---\n\n# Spatial Views skills\n\n${NO_TOOLS}\n\nUse the \`spatial-views\` MCP tools. Pick the skill that fits:\n\n${skills
    .map((s) => `- **${s.name}**: ${s.description}`)
    .join("\n")}\n\n${parts.join("\n")}`;
}

/** Every generated file, relative to the skills/ folder. */
export function generated(skills: readonly Skill[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const s of skills) files[`cursor/${s.name}.mdc`] = cursorRule(s);
  files["windsurf/spatial-views.md"] = windsurfRules(skills);
  return files;
}

const exists = (p: string) => stat(p).then(() => true, () => false);

async function put(file: string, body: string, force: boolean, log: string[]): Promise<void> {
  if (!force && (await exists(file))) {
    log.push(`kept     ${file} (exists; --force to replace)`);
    return;
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, body, "utf8");
  log.push(`wrote    ${file}`);
}

/** Add our server to an `mcpServers` JSON file, leaving every other entry as it is. */
async function mergeMcp(file: string, entry: object, log: string[]): Promise<void> {
  let data: { mcpServers?: Record<string, unknown> } = {};
  if (await exists(file)) {
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch {
      log.push(`skipped  ${file} (not valid JSON; add the server by hand, see docs/install.md)`);
      return;
    }
  }
  if (data.mcpServers?.["spatial-views"]) {
    log.push(`kept     ${file} (spatial-views is already there)`);
    return;
  }
  data.mcpServers = { ...(data.mcpServers ?? {}), "spatial-views": entry };
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + "\n", "utf8");
  log.push(`updated  ${file}`);
}

/** True inside WSL: WSL_DISTRO_NAME is set, or /proc/version names Microsoft. */
export function detectWsl(env: NodeJS.ProcessEnv = process.env, procVersion?: string): boolean {
  if (env.WSL_DISTRO_NAME) return true;
  let v = procVersion;
  if (v === undefined) {
    try {
      v = readFileSync("/proc/version", "utf8");
    } catch {
      return false;
    }
  }
  return /microsoft/i.test(v);
}

/** Quote one word for bash -lc: bare when it is safe, else in single quotes. */
export const shellQuote = (w: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`);

export interface InitOptions {
  root: string;
  skillsDir: string;
  /** How to start the server: ["npx", "-y", "spatial-views"] or ["node", "/abs/dist/cli/index.js"]. */
  launch: string[];
  targets: { cursor: boolean; claude: boolean; windsurf: boolean };
  force?: boolean;
  /** Cursor on Windows connected to WSL starts MCP servers on the Windows side: launch through `wsl bash -lc`. */
  wsl?: boolean;
}

/** `npx spatial-views init`: the Skills and the MCP config, for Cursor, Claude Code and Windsurf. */
export async function init(opts: InitOptions): Promise<string[]> {
  const log: string[] = [];
  const skills = await readSkills(opts.skillsDir);
  const [command, ...pre] = opts.launch;
  const force = opts.force === true;
  if (opts.targets.claude) {
    for (const n of skillNames())
      await put(join(opts.root, ".claude", "skills", n, "SKILL.md"), await readSkillFile(opts.skillsDir, n), force, log);
    await mergeMcp(join(opts.root, ".mcp.json"), { command, args: [...pre, "mcp"] }, log);
  }
  if (opts.targets.cursor) {
    for (const s of skills) await put(join(opts.root, ".cursor", "rules", `${s.name}.mdc`), cursorRule(s), force, log);
    const entry = opts.wsl
      ? { command: "wsl", args: ["bash", "-lc", [command!, ...pre, "mcp", "--dir", opts.root].map(shellQuote).join(" ")] }
      : { command, args: [...pre, "mcp", "--dir", "${workspaceFolder}"] };
    await mergeMcp(join(opts.root, ".cursor", "mcp.json"), entry, log);
    if (opts.wsl)
      log.push("note     WSL found: .cursor/mcp.json runs the server through `wsl bash -lc`, because Cursor starts MCP servers on the Windows side.");
  }
  if (opts.targets.windsurf) {
    await put(join(opts.root, ".windsurf", "rules", "spatial-views.md"), windsurfRules(skills), force, log);
    log.push(
      "Windsurf keeps MCP servers in ~/.codeium/windsurf/mcp_config.json (not in the repo). Add:",
      JSON.stringify({ mcpServers: { "spatial-views": { command, args: [...pre, "mcp", "--dir", opts.root] } } }, null, 2),
    );
  }
  return log;
}

/** Rewrite skills/cursor and skills/windsurf from skills/claude (npm run skills), as shipped without the flag. */
export async function writeGenerated(skillsDir: string): Promise<string[]> {
  const files = generated(await readSkills(skillsDir, false));
  for (const [rel, body] of Object.entries(files)) {
    await mkdir(dirname(join(skillsDir, rel)), { recursive: true });
    await writeFile(join(skillsDir, rel), body, "utf8");
  }
  return Object.keys(files);
}
