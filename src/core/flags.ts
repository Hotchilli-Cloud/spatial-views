/**
 * Experimental features: Gaps, Features (the lasso's Make Gap and Make
 * Feature) and the work-split steps in the Skills. They stay in the code but
 * are hidden unless SPATIAL_VIEWS_EXPERIMENTAL=1 (Direction, 22 Nov 2026: the
 * free version is Docs and Diagrams). Swim lanes are not experimental: they
 * stay in the product (Settings: Lanes on this View), just not in the demo or
 * the default pre-audit.
 */
export const EXPERIMENTAL_ENV = "SPATIAL_VIEWS_EXPERIMENTAL";

export function experimental(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[EXPERIMENTAL_ENV] === "1";
}

/** What the canvas is told at start (GET /api/flags). */
export interface Flags {
  experimental: boolean;
}

export const flags = (env: NodeJS.ProcessEnv = process.env): Flags => ({ experimental: experimental(env) });
