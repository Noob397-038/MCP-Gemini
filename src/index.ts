import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();

// Setup CORS for Gemini browser requests
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-mcp-session-id"],
  })
);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

/**
 * Factory function to create and configure an MCP Server instance per request
 */
export function createConfiguredMcpServer(): {
  server: McpServer;
  registrationResult: ReturnType<typeof registerDynamicTools>;
} {
  const server = new McpServer({
    name: "mcp-gemini",
    version: "1.0.0",
  });

  const registrationResult = registerDynamicTools(server);
  return { server, registrationResult };
}

// ------------------------------------------------------------------
// Streamable HTTP Transport Handler (Required by Gemini Apps)
// ------------------------------------------------------------------
const handleStreamableHttp = async (req: Request, res: Response) => {
  try {
    const { server } = createConfiguredMcpServer();
    const transport = new StreamableHTTPServerTransport(req, res);
    await server.connect(transport);
  } catch (error: any) {
    console.error("[MCP HTTP] Streamable HTTP error:", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to process MCP request", details: error.message });
    }
  }
};

// Mount Streamable HTTP endpoints for Gemini Apps
app.post("/mcp", handleStreamableHttp);
app.post("/", handleStreamableHttp);

// Health check endpoint
app.get("/health", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledModules = modules.filter((m) => m.enabled).map((m) => m.id);

  res.status(200).json({
    status: "ok",
    service: "mcp-gemini",
    port: PORT,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    modules: {
      total: allModules.length,
      enabledCount: enabledModules.length,
      enabled: enabledModules,
    },
  });
});

// Root endpoint GET overview
app.get("/", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledCount = modules.filter((m) => m.enabled).length;

  res.json({
    name: "MCP-Gemini Unified Server",
    description: "Model Context Protocol server for Google-Owned Apps and GitHub",
    version: "1.0.0",
    transport: "Streamable HTTP",
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    endpoints: {
      mcp: "POST /mcp (Streamable HTTP transport)",
      health: "GET /health",
    },
    modulesSummary: {
      total: modules.length,
      enabled: enabledCount,
      disabled: modules.length - enabledCount,
    },
  });
});

// Global error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[Express] Uncaught error:", err);
  res.status(500).json({
    error: "Internal Server Error",
    message: err.message,
  });
});

// Start listening
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 MCP-Gemini Server listening on port ${PORT}`);
  console.log(`👉 Streamable HTTP Endpoint: http://localhost:${PORT}/mcp`);
});

const shutdown = (signal: string) => {
  console.log(`Received ${signal}. Shutting down server...`);
  server.close(() => process.exit(0));
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export default app;