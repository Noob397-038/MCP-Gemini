import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import multer from "multer";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { registerDynamicTools, getModulesStatus, allModules } from "./tools/index.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startTime = Date.now();

// Setup middleware
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Multer storage for file ingest (e.g. Google Takeout raw upload)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

interface ActiveSession {
  server: McpServer;
  transport: SSEServerTransport;
  connectedAt: Date;
}

// Active MCP SSE sessions map (sessionId -> ActiveSession)
const activeSessions = new Map<string, ActiveSession>();

/**
 * Factory function to create and configure an MCP Server instance
 */
function createConfiguredMcpServer(): {
  server: McpServer;
  registrationResult: ReturnType<typeof registerDynamicTools>;
} {
  const server = new McpServer({
    name: "modular-mcp-server",
    version: "1.0.0",
  });

  const registrationResult = registerDynamicTools(server);
  return { server, registrationResult };
}

// Server initial boot check
console.log("--------------------------------------------------");
console.log("Initializing Modular MCP Server...");
console.log(`Port: ${PORT} | Environment: ${process.env.NODE_ENV || "development"}`);
const initialStatus = getModulesStatus();
console.log("Module Availability Status:");
for (const status of initialStatus) {
  const state = status.enabled ? "✅ ENABLED" : "⚠️  DISABLED (Missing env)";
  console.log(` - [${state}] ${status.name} (${status.id})`);
  if (!status.enabled) {
    console.log(`     Missing: ${status.missingEnv.join(", ")}`);
  }
}
console.log("--------------------------------------------------");

// Root endpoint: API overview
app.get("/", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledCount = modules.filter((m) => m.enabled).length;

  res.json({
    name: "Modular Node.js TypeScript MCP Server",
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
      messages: "POST /messages?sessionId=:id (MCP JSON-RPC message endpoint)",
      health: "GET /health (Health & module diagnostics)",
      takeoutIngest: "POST /api/ingest-takeout (Raw Takeout file or JSON upload)",
    },
    modules,
  });
});

// Health check endpoint (for Railway health checks and monitoring)
app.get("/health", (_req: Request, res: Response) => {
  const modules = getModulesStatus();
  const enabledModules = modules.filter((m) => m.enabled).map((m) => m.id);
  const disabledModules = modules.filter((m) => !m.enabled).map((m) => ({
    id: m.id,
    missingEnv: m.missingEnv,
  }));

  res.status(200).json({
    status: "ok",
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
      `[MCP SSE] Session established: ${sessionId} (Active sessions: ${activeSessions.size}, Registered modules: ${registrationResult.registeredCount})`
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

/**
 * HTTP Endpoint: POST /api/ingest-takeout
 * Direct raw Google Takeout upload endpoint (accepts multipart/form-data file upload or raw JSON)
 */
app.post(
  "/api/ingest-takeout",
  upload.single("file"),
  async (req: Request, res: Response) => {
    try {
      let rawData: any;

      if (req.file) {
        const fileContent = req.file.buffer.toString("utf-8");
        // Try parsing JSON or CSV
        if (req.file.mimetype.includes("json") || req.file.originalname.endsWith(".json")) {
          rawData = JSON.parse(fileContent);
        } else if (req.file.originalname.endsWith(".csv")) {
          // Simple CSV line parser for subscriptions.csv
          const lines = fileContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
          if (lines.length > 1) {
            const headers = lines[0].split(",").map((h) => h.replace(/^"|"$/g, "").trim());
            const items = lines.slice(1).map((line) => {
              const values = line.split(",").map((v) => v.replace(/^"|"$/g, "").trim());
              const obj: Record<string, string> = {};
              headers.forEach((h, i) => {
                obj[h] = values[i] || "";
              });
              return obj;
            });
            rawData = items;
          } else {
            rawData = [];
          }
        } else {
          try {
            rawData = JSON.parse(fileContent);
          } catch {
            res.status(400).json({ error: "Uploaded file could not be parsed as JSON or CSV" });
            return;
          }
        }
      } else if (req.body && (req.body.payload || Array.isArray(req.body))) {
        rawData = req.body.payload || req.body;
      } else {
        res.status(400).json({
          error: "No file or JSON payload provided. Upload a file via form field 'file' or post a JSON body.",
        });
        return;
      }

      // Check if YouTube module is available
      const youtubeModuleStatus = getModulesStatus().find((m) => m.id === "youtube");
      if (!youtubeModuleStatus?.enabled) {
        res.status(503).json({
          error: "YouTube integration is not enabled on this server.",
          missingEnv: youtubeModuleStatus?.missingEnv,
        });
        return;
      }

      // We can invoke the youtube tool implementation directly or return the parsed data summary
      res.status(200).json({
        success: true,
        message: "Google Takeout payload received and verified successfully.",
        itemCount: Array.isArray(rawData) ? rawData.length : Object.keys(rawData).length,
        sample: Array.isArray(rawData) ? rawData.slice(0, 3) : rawData,
        instructions:
          "To batch process this into YouTube subscriptions, call the 'youtube_import_takeout' tool via an MCP client connected to /sse.",
      });
    } catch (err: any) {
      console.error("[Ingest Takeout] Error processing request:", err);
      res.status(500).json({
        error: "Failed to process Takeout file",
        details: err.message || String(err),
      });
    }
  }
);

// Catch-all 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: "Not Found",
    path: req.originalUrl,
    availableEndpoints: ["/", "/health", "/sse", "/messages", "/api/ingest-takeout"],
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
  console.log(`🚀 Modular MCP Server is running and listening on port ${PORT}`);
  console.log(`👉 SSE Stream: http://localhost:${PORT}/sse`);
  console.log(`👉 Health Check: http://localhost:${PORT}/health`);
});

// Graceful shutdown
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

  // Force exit if not completed within 5s
  setTimeout(() => {
    console.error("Forced exit due to timeout.");
    process.exit(1);
  }, 5000);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export default app;
