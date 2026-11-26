import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { UserError } from "../core/errors.js";

/**
 * The window the demo records: Chromium through Playwright, 1920x1080, light,
 * with no address bar or "controlled by automated software" bar. Captions and a
 * visible cursor are drawn by a script the runner adds to every page; the app
 * itself is not changed.
 */

export const VIEWPORT = { width: 1920, height: 1080 } as const;

const INSTALL = "npx playwright install chromium";

type Chromium = typeof import("@playwright/test").chromium;

/** Playwright's Chromium: `playwright`, else `@playwright/test` (a dev dependency here). */
export async function loadChromium(): Promise<Chromium> {
  for (const name of ["playwright", "@playwright/test"]) {
    try {
      const mod = (await import(name)) as { chromium?: Chromium; default?: { chromium?: Chromium } };
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (chromium) return chromium;
    } catch {
      // try the next one
    }
  }
  throw new UserError(
    "The demo drives a browser with Playwright, which is not installed next to spatial-views.\n" +
      "  In a clone of the repo: npm install (it is a dev dependency)\n" +
      "  Otherwise: npm install playwright, in the folder spatial-views is installed in\n" +
      `Then, once: ${INSTALL}`,
  );
}

/** Launch errors that mean "the browser was never downloaded" get the one command that fixes it. */
export function launchError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Executable doesn't exist|browserType\.launch.*(install|download)|playwright install/i.test(msg))
    return new UserError(`Playwright's Chromium is not installed. Run:\n  ${INSTALL}\nthen run the demo again.`);
  if (/Missing X server|\$DISPLAY|cannot open display|Looks like you launched a headed browser/i.test(msg))
    return new UserError("The demo opens a browser window, and there is no display here (no $DISPLAY). Run it on a desktop.");
  return err instanceof Error ? err : new Error(msg);
}

/** Open the window on `url`. `profile` is a fresh folder (so the theme is the default: light). */
export async function openWindow(url: string, profile: string, headless: boolean, onSpace: () => void): Promise<{ context: BrowserContext; page: Page }> {
  const chromium = await loadChromium();
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(profile, {
      headless,
      viewport: VIEWPORT,
      screen: VIEWPORT,
      deviceScaleFactor: 1,
      colorScheme: "light",
      reducedMotion: "no-preference",
      // No "Chrome is being controlled by automated test software" bar.
      ignoreDefaultArgs: ["--enable-automation"],
      args: [
        // An app window: no tabs, no address bar. Window capture records just the page.
        `--app=${url}`,
        "--window-position=0,0",
        `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
        "--disable-infobars",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=Translate,AutofillServerCommunication,MediaRouter",
        "--disable-session-crashed-bubble",
        "--hide-crash-restore-bubble",
        "--password-store=basic",
      ],
    });
  } catch (err) {
    throw launchError(err);
  }
  await context.exposeFunction("__svDemoSpace", onSpace);
  await context.addInitScript({ content: OVERLAY });
  // A leave prompt (unsaved changes) must never stall a take.
  context.on("page", (p) => p.on("dialog", (d) => void d.accept().catch(() => undefined)));
  const page = context.pages()[0] ?? (await context.newPage());
  page.on("dialog", (d) => void d.accept().catch(() => undefined));
  if (page.url() !== url) await page.goto(url);
  else await page.reload();
  return { context, page };
}

/**
 * The overlay: a caption card at the bottom and a cursor that follows the
 * mouse events Playwright sends (the OS cursor does not move). Space is caught
 * here while the runner waits for it, so it never clicks a focused button.
 */
const OVERLAY = String.raw`(() => {
  if (window.__svDemo) return;
  window.__svDemo = { waiting: false };
  const css = [
    "#sv-demo-cursor { position: fixed; left: 0; top: 0; width: 28px; height: 28px; z-index: 2147483647; pointer-events: none; transform: translate(-100px, -100px); will-change: transform; }",
    "#sv-demo-cursor svg { display: block; filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.35)); }",
    "#sv-demo-cursor .ring { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%; border: 2px solid rgba(37, 99, 235, 0.7); opacity: 0; transform: scale(0.4); }",
    "#sv-demo-cursor .ring.on { animation: sv-demo-ring 420ms ease-out; }",
    "@keyframes sv-demo-ring { 0% { opacity: 0.9; transform: scale(0.4); } 100% { opacity: 0; transform: scale(1.5); } }",
    "#sv-demo-caption { position: fixed; left: 50%; bottom: 18px; z-index: 2147483646; pointer-events: none; display: flex; align-items: center; gap: 14px; white-space: nowrap; transform: translate(-50%, 10px); opacity: 0; transition: opacity 320ms ease, transform 320ms ease; padding: 12px 26px 12px 14px; border-radius: 14px; background: rgba(255, 255, 255, 0.97); border: 1px solid rgba(15, 23, 42, 0.08); box-shadow: 0 10px 36px rgba(15, 23, 42, 0.14); font-family: Inter, \"Segoe UI\", system-ui, -apple-system, sans-serif; color: #0f172a; }",
    "#sv-demo-caption.on { opacity: 1; transform: translate(-50%, 0); }",
    "#sv-demo-caption.plain { padding-left: 26px; }",
    "#sv-demo-caption .kicker { flex: none; padding: 5px 11px; border-radius: 999px; font-size: 13px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: #1d4ed8; background: #dbeafe; }",
    "#sv-demo-caption .kicker.ai { color: #6d28d9; background: #ede9fe; }",
    "#sv-demo-caption .text { font-size: 23px; line-height: 1.3; font-weight: 500; }",
  ].join("\n");
  const mount = () => {
    if (document.getElementById("sv-demo-cursor")) return;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    const cursor = document.createElement("div");
    cursor.id = "sv-demo-cursor";
    cursor.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.2 16.3 L11.6 24 L15 22.5 L11.7 15 L19 15 Z" fill="#0f172a" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span class="ring"></span>';
    document.body.appendChild(cursor);
    const caption = document.createElement("div");
    caption.id = "sv-demo-caption";
    caption.innerHTML = '<span class="kicker"></span><span class="text"></span>';
    document.body.appendChild(caption);
    const at = window.__svDemo.at;
    if (at) cursor.style.transform = "translate(" + at[0] + "px, " + at[1] + "px)";
    if (window.__svDemo.caption) window.__svDemoCaption(window.__svDemo.caption.text, window.__svDemo.caption.kicker, true);
  };
  window.__svDemoCaption = (text, kicker, instant) => {
    window.__svDemo.caption = text ? { text, kicker } : null;
    const el = document.getElementById("sv-demo-caption");
    if (!el) return;
    const set = () => {
      el.querySelector(".kicker").textContent = kicker || "";
      el.querySelector(".kicker").className = "kicker" + (/^AI/.test(kicker || "") ? " ai" : "");
      el.querySelector(".kicker").style.display = kicker ? "" : "none";
      el.classList.toggle("plain", !kicker);
      el.querySelector(".text").textContent = text || "";
      if (text) el.classList.add("on");
    };
    if (!text) return el.classList.remove("on");
    if (instant || !el.classList.contains("on")) return set();
    el.classList.remove("on");
    setTimeout(set, 260);
  };
  const move = (e) => {
    window.__svDemo.at = [e.clientX, e.clientY];
    const c = document.getElementById("sv-demo-cursor");
    if (c) c.style.transform = "translate(" + e.clientX + "px, " + e.clientY + "px)";
  };
  window.addEventListener("mousemove", move, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("mousedown", () => {
    const r = document.querySelector("#sv-demo-cursor .ring");
    if (!r) return;
    r.classList.remove("on");
    void r.offsetWidth;
    r.classList.add("on");
  }, true);
  const editable = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  window.addEventListener("keydown", (e) => {
    if (e.key !== " " || e.repeat) return;
    // Typing a space into a field goes through, unless the runner is waiting for the key.
    if (!window.__svDemo.waiting && editable(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (window.__svDemo.waiting && typeof window.__svDemoSpace === "function") window.__svDemoSpace();
  }, true);
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();`;

export interface Pace {
  /** Multiplies every pause (1: a person's pace). */
  speed: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

type Point = { x: number; y: number };
type Target = Locator | Point;
const isPoint = (t: Target): t is Point => typeof (t as Point).x === "number" && typeof (t as Point).y === "number";

/** The person at the keyboard: the cursor glides, clicks land where it is, typing has a rhythm. */
export class Human {
  private at: Point = { x: VIEWPORT.width / 2, y: VIEWPORT.height * 0.62 };

  constructor(
    readonly page: Page,
    private readonly pace: Pace = { speed: 1 },
  ) {}

  pause(ms: number): Promise<void> {
    return sleep(ms * this.pace.speed);
  }

  /** Put the cursor where the last one was (after a reload) without a glide. */
  async place(): Promise<void> {
    await this.page.mouse.move(this.at.x, this.at.y);
  }

  /** Where a target is: a point, or the middle of a locator (nudged by dx, dy). */
  async point(t: Target, dx = 0, dy = 0): Promise<Point> {
    if (isPoint(t)) return { x: t.x + dx, y: t.y + dy };
    await t.waitFor({ state: "visible" });
    await t.scrollIntoViewIfNeeded().catch(() => undefined);
    const b = await t.boundingBox();
    if (!b) throw new Error(`not on screen: ${t.toString()}`);
    return { x: b.x + b.width / 2 + dx, y: b.y + b.height / 2 + dy };
  }

  /** Glide to a point, easing in and out, about 0.25 to 0.7 s. */
  async moveTo(p: Point): Promise<void> {
    const from = this.at;
    const d = Math.hypot(p.x - from.x, p.y - from.y);
    const steps = Math.max(6, Math.min(42, Math.round(d / 22)));
    for (let i = 1; i <= steps; i++) {
      const k = ease(i / steps);
      await this.page.mouse.move(from.x + (p.x - from.x) * k, from.y + (p.y - from.y) * k);
      await sleep(14 * this.pace.speed);
    }
    this.at = p;
  }

  async hover(t: Target, dx = 0, dy = 0): Promise<Point> {
    const p = await this.point(t, dx, dy);
    await this.moveTo(p);
    return p;
  }

  async click(t: Target, opts: { dx?: number; dy?: number } = {}): Promise<void> {
    const p = await this.hover(t, opts.dx, opts.dy);
    await this.pause(140);
    await this.page.mouse.click(p.x, p.y, { delay: 60 });
    await this.pause(220);
  }

  async dblclick(t: Target, opts: { dx?: number; dy?: number } = {}): Promise<void> {
    const p = await this.hover(t, opts.dx, opts.dy);
    await this.pause(160);
    await this.page.mouse.dblclick(p.x, p.y, { delay: 40 });
    await this.pause(260);
  }

  /** Press on a target, carry it by (dx, dy) at a hand's pace, let go. */
  async drag(t: Target, by: Point, from: { dx?: number; dy?: number } = {}): Promise<void> {
    const p = await this.hover(t, from.dx, from.dy);
    await this.pause(160);
    await this.page.mouse.down();
    await this.pause(120);
    // A small first move, so the canvas sees a drag start, then the rest.
    await this.moveTo({ x: p.x + Math.sign(by.x) * 4, y: p.y + Math.sign(by.y) * 4 });
    const steps = Math.max(18, Math.round(Math.hypot(by.x, by.y) / 6));
    const start = this.at;
    const end = { x: p.x + by.x, y: p.y + by.y };
    for (let i = 1; i <= steps; i++) {
      const k = ease(i / steps);
      await this.page.mouse.move(start.x + (end.x - start.x) * k, start.y + (end.y - start.y) * k);
      await sleep(16 * this.pace.speed);
    }
    this.at = end;
    await this.pause(120);
    await this.page.mouse.up();
    await this.pause(260);
  }

  /** Type at a person's rhythm. */
  async type(text: string): Promise<void> {
    for (const ch of text) {
      await this.page.keyboard.type(ch);
      await sleep((70 + Math.round(Math.random() * 60)) * this.pace.speed);
    }
  }

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
    await this.pause(160);
  }

  /** Scroll with the wheel where the cursor is, in small notches. */
  async scroll(dy: number): Promise<void> {
    const notches = Math.max(1, Math.round(Math.abs(dy) / 90));
    for (let i = 0; i < notches; i++) {
      await this.page.mouse.wheel(0, Math.sign(dy) * 90);
      await sleep(90 * this.pace.speed);
    }
  }
}

/** Captions, fit-to-view, screenshots: what the runner does to the window that is not a person's input. */
export class Screen {
  constructor(
    readonly page: Page,
    private readonly shotsDir?: string,
  ) {}

  /** Show a caption (a kicker such as "AI · over MCP" above it); empty hides it. */
  async caption(text: string, kicker = ""): Promise<void> {
    await this.page
      .evaluate(([t, k]) => (globalThis as unknown as { __svDemoCaption?: (t: string, k: string) => void }).__svDemoCaption?.(t!, k!), [text, kicker])
      .catch(() => undefined);
  }

  /** Fit the View to the window, without the cursor going to the button (the change, not the click, is the point). */
  async fit(): Promise<void> {
    const btn = this.page.getByRole("button", { name: /^fit view$/i }).first();
    if (await btn.count()) await btn.dispatchEvent("click").catch(() => undefined);
  }

  /** Put away the app's last toast ("Saved", "Pending in Approvals"): it stays until dismissed. */
  async dismissToast(): Promise<void> {
    const x = this.page.locator('.sv-toast button[aria-label="Dismiss"]');
    if (await x.count()) await x.first().dispatchEvent("click").catch(() => undefined);
  }

  /** Mark the page as waiting for space (the overlay then catches it). */
  async waiting(on: boolean): Promise<void> {
    await this.page.evaluate((w) => ((globalThis as unknown as { __svDemo?: { waiting: boolean } }).__svDemo ??= { waiting: w }).waiting = w, on).catch(() => undefined);
  }

  /** SV_SHOTS=<dir>: a screenshot per beat, to check a run without watching it. */
  async shot(name: string): Promise<void> {
    if (!this.shotsDir) return;
    await mkdir(this.shotsDir, { recursive: true });
    await this.page.screenshot({ path: join(this.shotsDir, `${name}.png`) }).catch(() => undefined);
  }
}
