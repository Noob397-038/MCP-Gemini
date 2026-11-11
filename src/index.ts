import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();

// 1. Enable CORS for Gemini origin and browser MCP clients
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

// ------------------------------------------------------------------
// SSE Stream Endpoints (GET /sse and GET /mcp)
// ------------------------------------------------------------------
const handleSseConnection = async (req: Request, res: Response) => {
  console.log(`[MCP SSE] Incoming GET connection from ${req.ip} on ${req.path}`);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // Disable Railway proxy buffering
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
      `[MCP SSE] Session established: ${sessionId} (Active: ${activeSessions.size}, Registered tools: ${registrationResult.registeredCount})`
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
};

app.get("/sse", handleSseConnection);
app.get("/mcp", handleSseConnection);

// ------------------------------------------------------------------
// JSON-RPC Message POST Endpoints (POST /messages, POST /sse, POST /mcp)
// ------------------------------------------------------------------
const handlePostMessage = async (req: Request, res: Response) => {
  const sessionId = (req.query.sessionId as string) || (req.headers["x-mcp-session-id"] as string);

  if (!sessionId) {
    if (activeSessions.size === 1) {
      const singleSession = activeSessions.values().next().value;
      if (singleSession) {
        await singleSession.transport.handlePostMessage(req, res, req.body);
        return;
      }
    }
    res.status(400).json({ error: "Missing required session identifier" });
    return;
  }

  const session = activeSessions.get(sessionId);
  if (!session) {
    res.status(404).json({ error: `Session not found or expired: ${sessionId}` });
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
};

app.post("/messages", handlePostMessage);
app.post("/sse", handlePostMessage);
app.post("/mcp", handlePostMessage);

// Root overview & Health diagnostics
app.get("/health", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledModules = modules.filter((m) => m.enabled).map((m) => m.id);

  res.status(200).json({
    status: "ok",
    service: "mcp-gemini",
    port: PORT,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    activeSessionsCount: activeSessions.size,
    modules: {
      total: allModules.length,
      enabledCount: enabledModules.length,
      enabled: enabledModules,
    },
  });
});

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
    endpoints: {
      sse: "GET /sse or GET /mcp (MCP Server-Sent Events stream)",
      messages: "POST /messages, POST /sse, or POST /mcp (MCP JSON-RPC endpoint)",
      health: "GET /health",
    },
    modulesSummary: {
      total: modules.length,
      enabled: enabledCount,
      disabled: modules.length - enabledCount,
    },
  });
});

// Catch-all 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: "Not Found",
    path: req.originalUrl,
    availableEndpoints: ["/", "/health", "/sse", "/mcp", "/messages"],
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

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 MCP-Gemini Server listening on port ${PORT}`);
  console.log(`👉 SSE Stream: http://localhost:${PORT}/sse`);
});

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
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export default app;