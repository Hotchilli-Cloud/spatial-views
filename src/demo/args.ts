import { UserError } from "../core/errors.js";

/** How `spatial-views demo` runs. */
export interface DemoOptions {
  /** Advance on a timer instead of waiting for the space key. */
  auto: boolean;
  /** With --auto: the pause between steps, in ms. */
  delay: number;
  /** Start at this step (1-based); the earlier steps' state is seeded without animation. */
  step: number;
  /** Hidden: no window (CI and smoke runs). */
  headless: boolean;
  /** The canvas port (default: a free one). */
  port?: number;
}

export const DEFAULT_DELAY = 2500;

export const DEMO_USAGE = `usage: spatial-views demo [--auto [--delay <ms>]] [--step <n>] [--port <n>]
  space        next step (in the browser window, or in this terminal)
  --auto       advance on a timer instead (--delay <ms> between steps, default ${DEFAULT_DELAY})
  --step <n>   start at step n; the earlier steps' state is set up at once, for retakes
  --port <n>   the canvas port (default: a free one)
  q, Ctrl+C    stop`;

/** The value after a flag (`--step 3` or `--step=3`), or an error naming the flag. */
function valueOf(argv: string[], i: number, name: string): { value: string; next: number } {
  const a = argv[i]!;
  if (a.startsWith(`${name}=`)) return { value: a.slice(name.length + 1), next: i };
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) throw new UserError(`${name} needs a value\n${DEMO_USAGE}`);
  return { value: v, next: i + 1 };
}

function int(value: string, name: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${name} must be a whole number from ${min} to ${max}, not "${value}"`);
  return n;
}

/** Parse the arguments after `demo`. `steps` is how many steps there are (for --step). */
export function parseDemoArgs(argv: string[], steps: number): DemoOptions {
  const out: DemoOptions = { auto: false, delay: DEFAULT_DELAY, step: 1, headless: false };
  let delayGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const flag = a.split("=")[0]!;
    if (a === "--auto") out.auto = true;
    else if (a === "--headless") out.headless = true;
    else if (flag === "--delay") {
      const { value, next } = valueOf(argv, i, "--delay");
      out.delay = int(value, "--delay", 0, 600_000);
      delayGiven = true;
      i = next;
    } else if (flag === "--step") {
      const { value, next } = valueOf(argv, i, "--step");
      out.step = int(value, "--step", 1, steps);
      i = next;
    } else if (flag === "--port") {
      const { value, next } = valueOf(argv, i, "--port");
      out.port = int(value, "--port", 1, 65535);
      i = next;
    } else throw new UserError(`spatial-views demo: unknown option "${a}"\n${DEMO_USAGE}`);
  }
  if (delayGiven && !out.auto) throw new UserError(`--delay goes with --auto\n${DEMO_USAGE}`);
  return out;
}
