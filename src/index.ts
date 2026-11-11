import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";
 
const app = express();
app.set("trust proxy", 1); // Railway sits behind a proxy
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();
 
// Fall back to the shared Google credentials for the YouTube module
process.env.YOUTUBE_CLIENT_ID ||= process.env.GOOGLE_CLIENT_ID;
process.env.YOUTUBE_CLIENT_SECRET ||= process.env.GOOGLE_CLIENT_SECRET;
process.env.YOUTUBE_REFRESH_TOKEN ||= process.env.GOOGLE_REFRESH_TOKEN;
 
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-api-key",
      "Accept",
      "mcp-session-id",
      "mcp-protocol-version",
      "last-event-id",
    ],
    exposedHeaders: ["mcp-session-id"],
  })
);
 
app.use(express.json({ limit: "50mb" }));
 
// ---------------------------------------------------------------------------
// Authentication (fail-closed). Set MCP_AUTH_TOKEN in Railway.
// Send it as: Authorization: Bearer <token> | x-api-key: <token> | ?key=<token>
// ---------------------------------------------------------------------------
const AUTH_TOKEN = (process.env.MCP_AUTH_TOKEN || "").trim();
 
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
 
function suppliedToken(req: Request): string {
  const header = req.get("authorization") || "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  const apiKey = (req.get("x-api-key") || "").trim();
  if (apiKey) return apiKey;
  return typeof req.query.key === "string" ? req.query.key.trim() : "";
}
 
function isAuthorized(req: Request): boolean {
  if (!AUTH_TOKEN) return false;
  const supplied = suppliedToken(req);
  return supplied.length > 0 && safeEqual(supplied, AUTH_TOKEN);
}
 
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!AUTH_TOKEN) {
    res.status(503).json({ error: "Server is locked: MCP_AUTH_TOKEN is not set in the environment." });
    return;
  }
  if (!isAuthorized(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}
 
if (!AUTH_TOKEN) {
  console.warn("MCP_AUTH_TOKEN is not set: /mcp will return 503 until it is configured.");
}
 
// Counters so /health (with the token) shows whether Gemini has reached /mcp
let mcpRequestCount = 0;
let lastMcpRequestAt: string | null = null;
 
/**
 * Create a fresh MCP server instance with all enabled modules registered.
 */
export function createConfiguredMcpServer(): {
  server: McpServer;
  registrationResult: ReturnType<typeof registerDynamicTools>;
} {
  const server = new McpServer({ name: "mcp-gemini", version: "1.0.0" });
  const registrationResult = registerDynamicTools(server);
  return { server, registrationResult };
}
 
/**
 * MCP Streamable HTTP (stateless) using the SDK's own transport.
 * It handles Accept negotiation, notifications (202), JSON/SSE responses and
 * closing the response stream, which a hand-written transport easily gets wrong.
 */
app.post("/mcp", requireAuth, async (req: Request, res: Response) => {
  mcpRequestCount++;
  lastMcpRequestAt = new Date().toISOString();
  try {
    const { server } = createConfiguredMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error: any) {
    console.error("[MCP HTTP] Error handling request:", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: "Internal server error" },
      });
    }
  }
});
 
// Stateless server: no standalone SSE stream and no sessions to delete
const methodNotAllowed = (_req: Request, res: Response) => {
  res.status(405).set("Allow", "POST").json({
    jsonrpc: "2.0",
    id: null,
    error: { code: -32000, message: "Method not allowed. Use POST /mcp." },
  });
};
app.get("/mcp", requireAuth, methodNotAllowed);
app.delete("/mcp", requireAuth, methodNotAllowed);
 
// Human-friendly root
app.get("/", (_req: Request, res: Response) => {
  res.status(200).json({ name: "MCP-Gemini Unified Server", status: "ok", mcp: "POST /mcp" });
});
 
// Health: minimal when public, full details only with the token
app.get("/health", (req: Request, res: Response) => {
  const uptimeSeconds = Math.floor((Date.now() - startTime) / 1000);
  if (!isAuthorized(req)) {
    res.status(200).json({ status: "ok", uptimeSeconds });
    return;
  }
  const modules = getModulesStatus();
  const enabledModules = modules.filter((m) => m.enabled).map((m) => m.id);
  res.status(200).json({
    status: "ok",
    service: "mcp-gemini",
    port: PORT,
    timestamp: new Date().toISOString(),
    uptimeSeconds,
    mcpRequestCount,
    lastMcpRequestAt,
    modules: {
      total: allModules.length,
      enabledCount: enabledModules.length,
      enabled: enabledModules,
      disabled: modules.filter((m) => !m.enabled),
    },
  });
});
 
// Global error handler (also catches malformed JSON bodies)
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status === 500) console.error("[Express] Uncaught error:", err);
  res.status(status).json({
    jsonrpc: "2.0",
    id: null,
    error: { code: status === 400 ? -32700 : -32603, message: status === 400 ? "Parse error" : "Internal Server Error" },
  });
});
 
const httpServer = app.listen(PORT, "0.0.0.0", () => {
  console.log(`MCP-Gemini Server listening on port ${PORT}`);
  console.log(`Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
});
 
const shutdown = (signal: string) => {
  console.log(`Received ${signal}. Shutting down server...`);
  httpServer.close(() => process.exit(0));
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
 
export default app;
 