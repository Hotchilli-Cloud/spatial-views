import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { BrowserContext } from "@playwright/test";
import { UserError } from "../core/errors.js";
import { DEMO_USAGE, parseDemoArgs, type DemoOptions } from "./args.js";
import { Human, loadChromium, openWindow, Screen } from "./browser.js";
import { SOURCES } from "./platform.js";
import { OVERVIEW_ID, STEP_COUNT, steps, type Stage } from "./steps.js";

/**
 * `spatial-views demo`: the scripted demo, for recording. A throwaway home
 * folder, the canvas on it, the repo's own MCP server over stdio as the AI,
 * and a Chromium window driven by Playwright as the person. Everything runs on
 * 127.0.0.1; nothing is fetched from the network.
 */

const EXAMPLES = fileURLToPath(new URL("../../examples/platform/", import.meta.url));

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      srv.close(() => (a && typeof a === "object" ? resolve(a.port) : reject(new Error("no free port"))));
    });
  });
}

/** The environment both servers run with: the throwaway home, folder storage, no experimental features. */
export function demoEnv(home: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, SPATIAL_VIEWS_HOME: home };
  for (const k of ["SPATIAL_VIEWS_STORAGE", "SPATIAL_VIEWS_DATABASE_URL", "SPATIAL_VIEWS_EXPERIMENTAL", "NODE_CHANNEL_FD", "NODE_CHANNEL_SERIALIZATION_MODE"])
    delete out[k];
  return out;
}

/** examples/platform, copied out; each repo marked as one (a .git folder), so add_source sees a repo. */
export async function copyPlatform(to: string): Promise<void> {
  await cp(EXAMPLES, to, { recursive: true });
  for (const s of SOURCES) if (s !== "docs") await mkdir(join(to, s, ".git"), { recursive: true });
}

/** A client for the canvas's local API. */
export function httpClient(base: string): Stage["http"] {
  return async <T>(method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return (text ? JSON.parse(text) : undefined) as T;
  };
}

/** An MCP tool call that returns {isError, text}, like the tests' helpers. */
export function mcpCall(client: Client): Stage["ai"] {
  return async (name, args = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
    return { isError: res.isError === true, text: res.content.map((c) => c.text).join("\n") };
  };
}

async function waitForCanvas(base: string, child: ChildProcess, err: () => string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(`the canvas stopped before it started:\n${err()}`);
    if (await fetch(`${base}/api/projects`).then((r) => r.ok, () => false)) return;
    await sleep(100);
  }
  throw new Error(`the canvas did not start on ${base}:\n${err()}`);
}

/** Space (in the window or this terminal) or a timer: when to go on. */
class Advance {
  private resolve: (() => void) | null = null;

  constructor(
    private readonly opts: DemoOptions,
    private readonly screen: () => Screen | null,
  ) {}

  /** A space press, from the page or the terminal. Ignored unless something is waiting for it. */
  fire(): void {
    const r = this.resolve;
    this.resolve = null;
    r?.();
  }

  async next(label: string, ms = this.opts.delay): Promise<void> {
    if (this.opts.auto) {
      console.log(`  ${label}`);
      return sleep(ms);
    }
    console.log(`  [space] ${label}`);
    await this.screen()?.waiting(true);
    await new Promise<void>((r) => (this.resolve = r));
    await this.screen()?.waiting(false);
  }
}

export async function runDemo(argv: string[], cli: string): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(DEMO_USAGE);
    return 0;
  }
  const opts = parseDemoArgs(argv, STEP_COUNT);
  if (!(await stat(EXAMPLES).catch(() => null))?.isDirectory()) throw new UserError(`the demo's example platform is missing (${EXAMPLES})`);
  // Fail before anything starts if the browser driver is not there.
  await loadChromium();

  const tmp = await mkdtemp(join(tmpdir(), "sv-demo-"));
  const home = join(tmp, "home");
  const disk = join(tmp, "platform");
  // The app adds an example toolbox to a home with no toolboxes/ folder: make it, so the Toolbox stays as shipped.
  await mkdir(join(home, "toolboxes"), { recursive: true });
  await copyPlatform(disk);
  const env = demoEnv(home);
  const port = opts.port ?? (await freePort());
  const base = `http://127.0.0.1:${port}`;

  let canvas: ChildProcess | null = null;
  let ai: Client | null = null;
  let context: BrowserContext | null = null;
  let screen: Screen | null = null;
  const advance = new Advance(opts, () => screen);
  const tty = process.stdin.isTTY ? process.stdin : null;

  let cleaning: Promise<void> | null = null;
  const cleanup = () =>
    (cleaning ??= (async () => {
      if (tty) {
        tty.setRawMode(false);
        tty.pause();
      }
      await context?.close().catch(() => undefined);
      await ai?.close().catch(() => undefined);
      canvas?.kill();
      await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    })());
  const quit = (code: number) => void cleanup().finally(() => process.exit(code));
  const onSignal = () => quit(130);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  if (tty) {
    tty.setRawMode(true);
    tty.resume();
    tty.on("data", (b: Buffer) => {
      const k = b.toString();
      if (k === "\u0003" || k === "q") quit(130);
      else if (k === " " || k === "\r" || k === "\n") advance.fire();
    });
  }

  try {
    let err = "";
    canvas = spawn(process.execPath, [cli, "--port", String(port)], { env, cwd: home, stdio: ["ignore", "ignore", "pipe"] });
    canvas.stderr?.on("data", (d) => (err = (err + d).slice(-4000)));
    await waitForCanvas(base, canvas, () => err);

    // The AI: the repo's own MCP server, global (no project until use_project), on the same home.
    ai = new Client({ name: "claude-code", version: "1.0.0" });
    await ai.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp", "--global"], env: env as Record<string, string>, cwd: home, stderr: "ignore" }));

    const stage: Stage = { ai: mcpCall(ai), http: httpClient(base), disk };
    const list = steps((rel) => readFile(join(disk, rel), "utf8"));

    console.log(`Spatial Views demo on ${base} (a throwaway home: ${home})`);
    for (let i = 0; i < opts.step - 1; i++) await list[i]!.seed(stage);
    if (opts.step > 1) console.log(`  ${opts.step === 2 ? "step 1" : `steps 1-${opts.step - 1}`} set up`);

    const url = opts.step > 1 ? `${base}/#/view/${OVERVIEW_ID}` : `${base}/`;
    const win = await openWindow(url, join(tmp, "browser"), opts.headless, () => advance.fire());
    context = win.context;
    const page = win.page;
    // Closing the window ends the demo.
    page.on("close", () => void (cleaning ?? quit(0)));
    screen = new Screen(page, process.env.SV_SHOTS);
    const human = new Human(page);
    if (opts.step > 1) await page.getByTestId("sv-crumbs").waitFor();
    await human.place();
    await screen.fit();

    console.log(opts.auto ? `--auto: a step every ${opts.delay} ms` : "space (in the window or here) for the next step; q or Ctrl+C to stop");
    for (let n = opts.step; n <= list.length; n++) {
      const step = list[n - 1]!;
      await advance.next(n === opts.step ? `ready: step ${n} of ${list.length}, ${step.title}` : `step ${n} of ${list.length}: ${step.title}`);
      await screen.dismissToast();
      await step.play(stage, { page, human, screen });
      await screen.shot(`step-${n}`);
    }
    await screen.caption("");
    await advance.next("done: space to close");
    return 0;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await cleanup();
  }
}
