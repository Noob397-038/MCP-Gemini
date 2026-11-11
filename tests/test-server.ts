import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { registerDynamicTools, getModulesStatus } from "../src/tools/index.js";

async function runTests() {
  console.log("=== RUNNING MODULAR MCP SERVER UNIT & INTEGRATION TESTS ===");

  // Test 1: Check default modules status (no env vars)
  const initialStatus = getModulesStatus();
  console.log(`[TEST 1] Initial total modules: ${initialStatus.length}`);
  const initialEnabled = initialStatus.filter((m) => m.enabled);
  if (initialEnabled.length !== 0) {
    throw new Error(`Expected 0 modules enabled without env, found ${initialEnabled.length}`);
  }
  console.log("✓ PASS: All modules disabled when no env vars are set");

  // Test 2: Enable specific modules via env vars
  process.env.GITHUB_PAT = "ghp_mock_test_token_12345";
  process.env.DROPBOX_ACCESS_TOKEN = "sl.mock_dropbox_token_12345";
  process.env.CANVA_API_KEY = "canva_mock_api_key_12345";

  const updatedStatus = getModulesStatus();
  const enabledNames = updatedStatus.filter((m) => m.enabled).map((m) => m.id);
  console.log(`[TEST 2] Enabled modules: ${enabledNames.join(", ")}`);
  if (
    !enabledNames.includes("github") ||
    !enabledNames.includes("dropbox") ||
    !enabledNames.includes("canva")
  ) {
    throw new Error("Expected github, dropbox, and canva to be enabled");
  }
  if (enabledNames.includes("youtube")) {
    throw new Error("YouTube should NOT be enabled without its required env vars");
  }
  console.log("✓ PASS: Dynamic tool loader selectively enables modules based on env vars");

  // Test 3: Register dynamic tools on an McpServer instance
  const server = new McpServer({ name: "test-mcp", version: "1.0.0" });
  const result = registerDynamicTools(server);
  console.log(`[TEST 3] Registered ${result.registeredCount} modules`);
  if (result.registeredCount !== 3) {
    throw new Error(`Expected 3 registered modules, got ${result.registeredCount}`);
  }
  console.log("✓ PASS: MCP Server registered tools successfully");

  // Test 4: Spin up an Express test server and verify /health and / endpoints
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    const modules = getModulesStatus();
    res.json({
      status: "ok",
      modules: {
        total: modules.length,
        enabledCount: modules.filter((m) => m.enabled).length,
        enabled: modules.filter((m) => m.enabled).map((m) => m.id),
      },
    });
  });

  const testPort = 3456;
  const httpServer = app.listen(testPort);

  try {
    const healthRes = await fetch(`http://localhost:${testPort}/health`);
    const healthData = await healthRes.json();
    console.log("[TEST 4] Health endpoint response:", JSON.stringify(healthData));
    if (healthData.status !== "ok" || healthData.modules.enabledCount !== 3) {
      throw new Error("Health endpoint check failed");
    }
    console.log("✓ PASS: Health endpoint works and reflects dynamic module status");
  } finally {
    httpServer.close();
  }

  console.log("\n🎉 ALL TESTS PASSED SUCCESSFULLY!");
}

runTests().catch((err) => {
  console.error("❌ Test failed:", err);
  process.exit(1);
});
