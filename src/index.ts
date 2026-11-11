import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();

// Enable CORS for Gemini origin and browser MCP clients
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-mcp-session-id", "Accept", "Mcp-Version"],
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

/**
 * Native Streamable HTTP Transport implementation for Gemini Apps
 */
class StreamableHttpTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: any) => void;
  private res: Response;
  private isSseStream: boolean;

  constructor(req: Request, res: Response) {
    this.res = res;
    const accept = req.headers.accept || "";
    this.isSseStream = accept.includes("text/event-stream");

    if (this.isSseStream) {
      this.res.setHeader("Content-Type", "text/event-stream");
      this.res.setHeader("Cache-Control", "no-cache, no-transform");
      this.res.setHeader("Connection", "keep-alive");
      this.res.setHeader("X-Accel-Buffering", "no");
      if (typeof this.res.flushHeaders === "function") {
        this.res.flushHeaders();
      }
    }
  }

  async start(): Promise<void> {}

  async send(message: any): Promise<void> {
    if (this.isSseStream) {
      this.res.write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
      if (typeof (this.res as any).flush === "function") {
        (this.res as any).flush();
      }
    } else {
      if (!this.res.headersSent) {
        this.res.setHeader("Content-Type", "application/json");
        this.res.json(message);
      }
    }
  }

  async close(): Promise<void> {
    if (this.isSseStream && !this.res.writableEnded) {
      this.res.end();
    }
    if (this.onclose) this.onclose();
  }

  receiveMessage(message: any) {
    if (this.onmessage) {
      this.onmessage(message);
    }
  }
}

// ------------------------------------------------------------------
// Streamable HTTP Endpoints (POST /mcp and POST /)
// ------------------------------------------------------------------
const handleHttpMcpRequest = async (req: Request, res: Response) => {
  if (req.method === "OPTIONS") {
    res.sendStatus(200);
    return;
  }

  try {
    const { server } = createConfiguredMcpServer();
    const transport = new StreamableHttpTransport(req, res);

    await server.connect(transport);
    transport.receiveMessage(req.body);

    if (!req.body?.id && !res.headersSent && !(req.headers.accept || "").includes("text/event-stream")) {
      res.status(202).end();
    }
  } catch (error: any) {
    console.error("[MCP HTTP] Error handling request:", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        id: req.body?.id || null,
        error: { code: -32603, message: error.message || "Internal server error" },
      });
    }
  }
};

app.post("/mcp", handleHttpMcpRequest);
app.post("/", handleHttpMcpRequest);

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

// Root API overview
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
      mcp: "POST /mcp or POST / (Streamable HTTP transport)",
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