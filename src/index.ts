import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();

// Configure CORS for Gemini browser app origin
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-mcp-session-id", "Accept", "Mcp-Version"],
    exposedHeaders: ["x-mcp-session-id"],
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
// SSE Connection Handler (GET /sse and GET /mcp)
// ------------------------------------------------------------------
const handleSseConnection = async (req: Request, res: Response) => {
  console.log(`[MCP SSE] Connection attempt from ${req.ip}`);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  try {
    const { server, registrationResult } = createConfiguredMcpServer();

    // Dynamically build absolute message target URL for web clients
    const host = req.get("host") || "web-production-de389ffc.up.railway.app";
    const protocol = req.headers["x-forwarded-proto"] || "https";
    const absoluteMessagesUrl = `${protocol}://${host}/messages`;

    const transport = new SSEServerTransport(absoluteMessagesUrl, res);
    const sessionId = transport.sessionId;

    activeSessions.set(sessionId, {
      server,
      transport,
      connectedAt: new Date(),
    });

    console.log(`[MCP SSE] Active session established: ${sessionId} (Tools: ${registrationResult.registeredCount})`);

    transport.onclose = () => {
      console.log(`[MCP SSE] Session closed: ${sessionId}`);
      activeSessions.delete(sessionId);
    };

    transport.onerror = (err) => {
      console.error(`[MCP SSE] Session error ${sessionId}:`, err);
    };

    await server.connect(transport);
  } catch (error: any) {
    console.error("[MCP SSE] Error during connection setup:", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to set up SSE transport", details: error.message });
    }
  }
};

app.get("/sse", handleSseConnection);
app.get("/mcp", handleSseConnection);

// ------------------------------------------------------------------
// JSON-RPC Message Receiver (POST /messages)
// ------------------------------------------------------------------
app.post("/messages", async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;

  if (!sessionId) {
    res.status(400).json({ error: "Missing required 'sessionId' query parameter" });
    return;
  }

  const session = activeSessions.get(sessionId);
  if (!session) {
    res.status(404).json({ error: `Session not active or expired: ${sessionId}` });
    return;
  }

  try {
    await session.transport.handlePostMessage(req, res, req.body);
  } catch (error: any) {
    console.error(`[MCP SSE] Message handling error for ${sessionId}:`, error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to process message", details: error.message });
    }
  }
});

// ------------------------------------------------------------------
// Health Diagnostics & Endpoint Info (GET / and GET /health)
// ------------------------------------------------------------------
const handleStatusJson = (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledCount = modules.filter((m) => m.enabled).length;

  res.status(200).json({
    name: "MCP-Gemini Unified Server",
    description: "Model Context Protocol server for Google-Owned Apps and GitHub",
    version: "1.0.0",
    transport: "HTTP/SSE",
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    activeSessions: activeSessions.size,
    endpoints: {
      sse: "GET /sse (MCP Server-Sent Events stream)",
      messages: "POST /messages?sessionId=:id (MCP JSON-RPC endpoint)",
      health: "GET /health",
    },
    modulesSummary: {
      total: modules.length,
      enabled: enabledCount,
      disabled: modules.length - enabledCount,
    },
  });
};

app.get("/", handleStatusJson);

app.get("/health", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledModules = modules.filter((m) => m.enabled).map((m) => m.id);

  res.status(200).json({
    status: "ok",
    service: "mcp-gemini",
    port: PORT,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.