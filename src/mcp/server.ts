import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { VERSION } from "../core/version.js";

/**
 * The Spatial Views MCP server. Tools (views, gaps, pins, get_context, ...)
 * are registered here as the M0 tasks land; the skeleton exposes none yet.
 */
export function createServer(): McpServer {
  return new McpServer({ name: "spatial-views", version: VERSION });
}
