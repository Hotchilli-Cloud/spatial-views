#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/server.js";
import { VERSION } from "../core/version.js";

const HELP = `spatial-views ${VERSION}

Usage:
  npx spatial-views            open the canvas on http://127.0.0.1:4317 for the current repo
  npx spatial-views mcp        run the MCP server on stdio (for Cursor / Claude Code)

Options:
  --port <n>                   canvas port (default 4317)
  --help, --version`;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

async function runMcp(): Promise<void> {
  await createServer().connect(new StdioServerTransport());
}

function runApp(port: number): void {
  const appDir = fileURLToPath(new URL("../app/", import.meta.url));
  const server = createHttpServer(async (req, res) => {
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
    const file = normalize(join(appDir, urlPath === "/" ? "index.html" : urlPath));
    if (!file.startsWith(appDir.endsWith(sep) ? appDir : appDir + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Spatial Views on http://127.0.0.1:${port} (repo: ${process.cwd()})`);
  });
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
} else if (args.includes("--version")) {
  console.log(VERSION);
} else if (args[0] === "mcp") {
  await runMcp();
} else {
  const i = args.indexOf("--port");
  const port = i >= 0 ? Number(args[i + 1]) : 4317;
  runApp(Number.isInteger(port) && port > 0 ? port : 4317);
}
