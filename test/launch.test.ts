import { describe, expect, it } from "vitest";
import { portError, resolveLaunch, viaNpx } from "../src/core/launch.js";
import { isAnyAbs, nativeAbs, repoPath, samePath } from "../src/core/paths.js";
import { localPath } from "../src/core/project.js";

describe("resolveLaunch: what each IDE runs, absolute", () => {
  const cache = "/home/me/.npm/_npx/abc/node_modules/spatial-views/dist/cli/index.js";

  it("Windows: cmd /c npx through npx, node.exe plus the CLI from a clone; never bare npx", () => {
    const win = { platform: "win32" as const, execPath: "C:\\Program Files\\nodejs\\node.exe" };
    expect(resolveLaunch({ ...win, cli: "C:\\Users\\t\\AppData\\Local\\npm-cache\\_npx\\1\\node_modules\\spatial-views\\dist\\cli\\index.js" })).toEqual({
      argv: ["cmd", "/c", "npx", "-y", "spatial-views"],
    });
    expect(resolveLaunch({ ...win, cli: "C:\\git\\spatial-views\\dist\\cli\\index.js" })).toEqual({
      argv: ["C:\\Program Files\\nodejs\\node.exe", "C:\\git\\spatial-views\\dist\\cli\\index.js"],
    });
  });

  it("macOS (Homebrew): absolute node plus npx-cli.js, with node's folder on PATH", () => {
    const r = resolveLaunch({ platform: "darwin", execPath: "/opt/homebrew/bin/node", cli: cache, exists: (p) => p.endsWith("npx-cli.js") });
    expect(r.argv).toEqual(["/opt/homebrew/bin/node", "/opt/homebrew/lib/node_modules/npm/bin/npx-cli.js", "-y", "spatial-views"]);
    expect(r.env).toEqual({ PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" });
  });

  it("Linux / nvm: absolute node; a clone or a global install points at its own CLI file", () => {
    const node = "/home/me/.nvm/versions/node/v22.1.0/bin/node";
    const r = resolveLaunch({ platform: "linux", execPath: node, cli: cache, exists: () => true });
    expect(r.argv[0]).toBe(node);
    expect(r.env?.PATH.startsWith("/home/me/.nvm/versions/node/v22.1.0/bin:")).toBe(true);
    const global = "/home/me/.nvm/versions/node/v22.1.0/lib/node_modules/spatial-views/dist/cli/index.js";
    expect(resolveLaunch({ platform: "linux", execPath: node, cli: global })).toEqual({ argv: [node, global] });
    expect(resolveLaunch({ platform: "darwin", execPath: "/usr/local/bin/node", cli: "/Users/me/sv/dist/cli/index.js" })).toEqual({
      argv: ["/usr/local/bin/node", "/Users/me/sv/dist/cli/index.js"],
    });
  });

  it("falls back to the npx next to node, then to this copy", () => {
    const only = (want: string) => (p: string) => p === want;
    expect(resolveLaunch({ platform: "linux", execPath: "/usr/bin/node", cli: cache, exists: only("/usr/bin/npx") }).argv).toEqual(["/usr/bin/npx", "-y", "spatial-views"]);
    expect(resolveLaunch({ platform: "linux", execPath: "/usr/bin/node", cli: cache, exists: () => false })).toEqual({ argv: ["/usr/bin/node", cache] });
    expect(viaNpx(cache)).toBe(true);
  });
});

describe("both spellings of a Windows path", () => {
  it("c:\\git\\x is /mnt/c/git/x in WSL, and /mnt/c/git/x is c:\\git\\x on Windows", () => {
    expect(nativeAbs("c:\\git\\x", "linux")).toBe("/mnt/c/git/x");
    expect(nativeAbs("C:/Git/x/", "linux")).toBe("/mnt/c/Git/x");
    expect(nativeAbs("/mnt/c/git/x", "win32")).toBe("c:\\git\\x");
    expect(nativeAbs("/mnt/D", "win32")).toBe("d:\\");
    expect(nativeAbs("relative/x", "linux")).toBeNull();
    expect(localPath("C:\\p", "/mnt/c/git/api", "win32")).toBe("c:\\git\\api");
    expect(isAnyAbs("/mnt/c/x") && isAnyAbs("c:\\x") && !isAnyAbs("x")).toBe(true);
  });

  it("compares the same folder as equal however it is written", () => {
    expect(samePath("c:\\git\\x", "/mnt/c/git/x", "linux")).toBe(true);
    expect(samePath("C:\\Git\\X", "/mnt/c/git/x", "win32")).toBe(true);
    expect(samePath("/mnt/c/git/x", "/mnt/c/git/y", "linux")).toBe(false);
  });

  it("repoPath takes a drive path inside a WSL repo", () => {
    if (process.platform === "win32") return;
    expect(repoPath("/mnt/c/git/api", "c:\\git\\api\\src\\a.ts")).toBe("src/a.ts");
    expect(() => repoPath("/mnt/c/git/api", "c:\\git\\web\\a.ts")).toThrow(/outside/);
  });
});

describe("the port-in-use message", () => {
  it("says the port is taken and gives the next one to try", () => {
    const m = portError(4317, { code: "EADDRINUSE", message: "listen EADDRINUSE: address already in use 127.0.0.1:4317" });
    expect(m).toMatch(/port 4317 is in use/);
    expect(m).toMatch(/http:\/\/127\.0\.0\.1:4317/);
    expect(m).toMatch(/--port 4318/);
  });
  it("other errors keep the system message", () => {
    expect(portError(80, { code: "EACCES", message: "x" })).toMatch(/not allowed[\s\S]*--port 4317/);
    expect(portError(4317, { message: "boom" })).toMatch(/could not start on port 4317: boom/);
  });
});
