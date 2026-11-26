import { describe, expect, it } from "vitest";
import { DEFAULT_DELAY, parseDemoArgs } from "../src/demo/args.js";
import { launchError } from "../src/demo/browser.js";
import { demoEnv } from "../src/demo/run.js";
import { STEP_COUNT, steps } from "../src/demo/steps.js";

describe("spatial-views demo: arguments", () => {
  const parse = (...a: string[]) => parseDemoArgs(a, STEP_COUNT);

  it("waits for space from step 1 by default", () => {
    expect(parse()).toEqual({ auto: false, delay: DEFAULT_DELAY, step: 1, headless: false });
  });

  it("--auto runs on a timer, --delay sets it (either form)", () => {
    expect(parse("--auto")).toMatchObject({ auto: true, delay: DEFAULT_DELAY });
    expect(parse("--auto", "--delay", "900")).toMatchObject({ auto: true, delay: 900 });
    expect(parse("--delay=0", "--auto")).toMatchObject({ auto: true, delay: 0 });
  });

  it("--step N starts there, 1 to the last step", () => {
    expect(parse("--step", "5").step).toBe(5);
    expect(parse(`--step=${STEP_COUNT}`).step).toBe(STEP_COUNT);
    for (const bad of ["0", String(STEP_COUNT + 1), "2.5", "two"]) expect(() => parse("--step", bad)).toThrow(/--step must be a whole number/);
    expect(() => parse("--step")).toThrow(/--step needs a value/);
    expect(() => parse("--step", "--auto")).toThrow(/--step needs a value/);
  });

  it("--port and the hidden --headless", () => {
    expect(parse("--port", "4400", "--headless")).toMatchObject({ port: 4400, headless: true });
    expect(() => parse("--port", "70000")).toThrow(/--port/);
  });

  it("refuses what it does not know, and --delay without --auto", () => {
    expect(() => parse("--fast")).toThrow(/unknown option "--fast"/);
    expect(() => parse("3")).toThrow(/unknown option "3"/);
    expect(() => parse("--delay", "500")).toThrow(/--delay goes with --auto/);
    expect(() => parse("--auto", "--delay", "-1")).toThrow(/--delay must be/);
  });

  it("there is a step for every number --step takes", () => {
    expect(steps(async () => "")).toHaveLength(STEP_COUNT);
  });
});

describe("spatial-views demo: set-up", () => {
  it("the servers get the throwaway home, folder storage and no experimental features", () => {
    const env = demoEnv("/tmp/sv-demo-x/home", {
      PATH: "/bin",
      SPATIAL_VIEWS_HOME: "/home/me/SpatialViews",
      SPATIAL_VIEWS_STORAGE: "postgres",
      SPATIAL_VIEWS_DATABASE_URL: "postgres://x",
      SPATIAL_VIEWS_EXPERIMENTAL: "1",
    });
    expect(env).toEqual({ PATH: "/bin", SPATIAL_VIEWS_HOME: "/tmp/sv-demo-x/home" });
  });

  it("a browser that was never downloaded gets the one command that fixes it", () => {
    const e = launchError(new Error("browserType.launchPersistentContext: Executable doesn't exist at /x/chrome\n... npx playwright install ..."));
    expect(e.message).toMatch(/npx playwright install chromium/);
    expect(launchError(new Error("Missing X server or $DISPLAY")).message).toMatch(/no display/);
    expect(launchError(new Error("something else")).message).toBe("something else");
  });
});
