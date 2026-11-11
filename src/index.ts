import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();

// 1. Setup CORS middleware for browser-based MCP clients & Gemini origin
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-mcp-session-id"],
  })
);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

interface ActiveSession {
  server: McpServer;
  transport: SSEServerTransport;
  connectedAt: Date;
}

// Active MCP SSE sessions map (sessionId -> ActiveSession)
const activeSessions = new Map<string, ActiveSession>();

/**
 * Factory function to create and configure an MCP Server instance per connection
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

// Boot diagnostics
console.log("==================================================");
console.log("   🚀 Unified MCP-Gemini Server Initializing...   ");
console.log(`Port: ${PORT} | Node: ${process.version} | Env: ${process.env.NODE_ENV || "development"}`);
console.log("==================================================");
const initialStatus = getModulesStatus();
console.log("Available Modules & Integrations:");
for (const status of initialStatus) {
  const badge = status.enabled ? "✅ ENABLED" : "⚠️  DISABLED (Missing credentials)";
  console.log(` - [${badge}] ${status.name} (${status.id})`);
  if (!status.enabled) {
    console.log(`     Missing: ${status.missingEnv.join(", ")}`);
  }
}
console.log("==================================================");

// Root endpoint: API & MCP overview
app.get("/", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledCount = modules.filter((m) => m.enabled).length;

  res.json({
    name: "MCP-Gemini Unified Server",
    description: "Model Context Protocol server for Google-Owned Apps and GitHub",
    version: "1.0.0",
    transport: "HTTP/SSE",
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    activeSessions: activeSessions.size,
    modulesSummary: {
      total: modules.length,
      enabled: enabledCount,
      disabled: modules.length - enabledCount,
    },
    endpoints: {
      sse: "GET /sse (MCP Server-Sent Events stream)",
      messages: "POST /messages?sessionId=:id (MCP JSON-RPC endpoint)",
      health: "GET /health (Service and integration diagnostics)",
    },
    modules,
  });
});

// Health check endpoint
app.get("/health", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledModules = modules.filter((m) => m.enabled).map((m) => m.id);
  const disabledModules = modules
    .filter((m) => !m.enabled)
    .map((m) => ({ id: m.id, missing: m.missingEnv }));

  res.status(200).json({
    status: "ok",
    service: "mcp-gemini",
    port: PORT,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    activeSessionsCount: activeSessions.size,
    memoryUsage: process.memoryUsage(),
    modules: {
      total: allModules.length,
      enabledCount: enabledModules.length,
      enabled: enabledModules,
      disabled: disabledModules,
    },
  });
});

/**
 * MCP SSE Transport - GET /sse
 * Establishes an SSE stream for the MCP client and registers dynamically enabled tools
 */
app.get("/sse", async (req: Request, res: Response) => {
  console.log(`[MCP SSE] Incoming connection from ${req.ip}`);

  // Set SSE headers and disable Railway proxy buffering
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  try {
    const { server, registrationResult } = createConfiguredMcpServer();
    const transport = new SSEServerTransport("/messages", res);
    const sessionId = transport.sessionId;

    activeSessions.set(sessionId, {
      server,
      transport,
      connectedAt: new Date(),
    });

    console.log(
      `[MCP SSE] Session established: ${sessionId} (Active: ${activeSessions.size}, Registered modules: ${registrationResult.registeredCount})`
    );

    transport.onclose = () => {
      console.log(`[MCP SSE] Session closed: ${sessionId}`);
      activeSessions.delete(sessionId);
    };

    transport.onerror = (err) => {
      console.error(`[MCP SSE] Session error for ${sessionId}:`, err);
    };

    await server.connect(transport);
  } catch (error: any) {
    console.error("[MCP SSE] Error establishing SSE connection:", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to establish SSE transport", details: error.message });
    }
  }
});

/**
 * MCP Message Handling - POST /messages
 * Routes incoming JSON-RPC client messages to the corresponding active SSE transport session
 */
app.post("/messages", async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;

  if (!sessionId) {
    res.status(400).json({ error: "Missing required 'sessionId' query parameter" });
    return;
  }

  const session = activeSessions.get(sessionId);
  if (!session) {
    res.status(404).json({ error: `Session not found or already terminated: ${sessionId}` });
    return;
  }

  try {
    await session.transport.handlePostMessage(req, res, req.body);
  } catch (error: any) {
    console.error(`[MCP SSE] Error processing message for session ${sessionId}:`, error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Error processing MCP message", details: error.message });
    }
  }
});

// Catch-all 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: "Not Found",
    path: req.originalUrl,
    availableEndpoints: ["/", "/health", "/sse", "/messages"],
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
  console.log(`🚀 MCP-Gemini Server is running and listening on port ${PORT}`);
  console.log(`👉 SSE Stream: http://localhost:${PORT}/sse`);
  console.log(`👉 Health Check: http://localhost:${PORT}/health`);
});

// Graceful shutdown handling
const shutdown = (signal: string) => {
  console.log(`Received ${signal}. Shutting down server gracefully...`);
  for (const [sessionId, session] of activeSessions.entries()) {
    try {
      session.transport.close();
    } catch {
      // Ignore
    }
  }
  activeSessions.clear();

  server.close(() => {
    console.log("HTTP server closed.");
    process.exit(0);
  });

  setTimeout(() => {
    console.error("Forced exit due to timeout.");
    process.exit(1);
  }, 5000);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export default app;