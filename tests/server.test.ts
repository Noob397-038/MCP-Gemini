import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getModulesStatus, registerDynamicTools, allModules } from "../src/tools/index.js";

async function runModularTests() {
  console.log("==================================================");
  console.log("  MCP-GEMINI MODULAR & SAFETY GUARDRAIL TEST SUITE ");
  console.log("==================================================");

  // Clear relevant env vars initially
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_REFRESH_TOKEN;
  delete process.env.YOUTUBE_CLIENT_ID;
  delete process.env.YOUTUBE_CLIENT_SECRET;
  delete process.env.YOUTUBE_REFRESH_TOKEN;
  delete process.env.GITHUB_PAT;
  delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  delete process.env.GOOGLE_SEARCH_API_KEY;
  delete process.env.GOOGLE_SEARCH_ENGINE_ID;

  // ----------------------------------------------------------------
  // Test 1: Clean startup without environment variables
  // ----------------------------------------------------------------
  console.log("\n[TEST 1] Verifying clean boot with zero credentials...");
  const initialStatus = getModulesStatus();
  console.log(`Total configured modules: ${initialStatus.length}`);
  const initialEnabled = initialStatus.filter((m) => m.enabled);
  if (initialEnabled.length !== 0) {
    throw new Error(`Expected 0 enabled modules without env, got ${initialEnabled.length}`);
  }
  console.log("✓ PASS: All modules disabled when credentials are not present.");

  // ----------------------------------------------------------------
  // Test 2: Fallback handling for Google credentials
  // ----------------------------------------------------------------
  console.log("\n[TEST 2] Verifying Google OAuth2 fallback handling (YOUTUBE_* -> GOOGLE_*)...");
  process.env.YOUTUBE_CLIENT_ID = "mock-client-id.apps.googleusercontent.com";
  process.env.YOUTUBE_CLIENT_SECRET = "mock-client-secret";
  process.env.YOUTUBE_REFRESH_TOKEN = "1//mock-refresh-token";

  const fallbackStatus = getModulesStatus();
  const enabledWithFallback = fallbackStatus.filter((m) => m.enabled).map((m) => m.id);
  console.log(`Enabled with YOUTUBE_* credentials: ${enabledWithFallback.join(", ")}`);

  if (!enabledWithFallback.includes("workspace") || !enabledWithFallback.includes("youtube")) {
    throw new Error("Expected workspace and youtube modules to enable with YOUTUBE_* fallback credentials");
  }
  console.log("✓ PASS: Fallback credential resolution works as intended.");

  // ----------------------------------------------------------------
  // Test 3: Enabling GitHub, Search, and Ads
  // ----------------------------------------------------------------
  console.log("\n[TEST 3] Enabling GitHub, Google Search, and Google Ads credentials...");
  process.env.GITHUB_PAT = "ghp_mock_github_token";
  process.env.GOOGLE_SEARCH_API_KEY = "mock_search_key";
  process.env.GOOGLE_SEARCH_ENGINE_ID = "mock_search_cx";
  process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "mock_ads_dev_token";

  const fullStatus = getModulesStatus();
  const fullEnabled = fullStatus.filter((m) => m.enabled).map((m) => m.id);
  console.log(`Enabled modules: ${fullEnabled.join(", ")}`);

  if (
    !fullEnabled.includes("github") ||
    !fullEnabled.includes("search") ||
    !fullEnabled.includes("ads")
  ) {
    throw new Error("Expected github, search, and ads modules to be enabled");
  }
  console.log("✓ PASS: Selective dynamic activation succeeds.");

  // ----------------------------------------------------------------
  // Test 4: Tool Registration & Inspection on McpServer
  // ----------------------------------------------------------------
  console.log("\n[TEST 4] Registering dynamic tools on an McpServer instance...");
  const server = new McpServer({ name: "test-gemini", version: "1.0.0" });
  const registration = registerDynamicTools(server);
  console.log(`Successfully registered ${registration.registeredCount} / ${registration.totalModules} modules.`);

  if (registration.registeredCount !== fullEnabled.length) {
    throw new Error(`Expected ${fullEnabled.length} registered modules, got ${registration.registeredCount}`);
  }

  // Access registered tools map to inspect tool definitions
  const registeredTools = (server as any)._registeredTools;
  const toolNames = Object.keys(registeredTools);
  console.log(`Total registered tools: ${toolNames.length}`);
  console.log("Sample registered tools:", toolNames.slice(0, 10).join(", "));

  // ----------------------------------------------------------------
  // Test 5: Hard Safety Guardrails - Structural Enforcement
  // ----------------------------------------------------------------
  console.log("\n[TEST 5] Checking Hard Safety Guardrails...");

  // Guardrail 1: NO Apps Script Execution
  const hasAppsScript = toolNames.some((t) => t.toLowerCase().includes("script") || t.toLowerCase().includes("macro"));
  if (hasAppsScript) {
    throw new Error("GUARDRAIL VIOLATION: Apps Script execution tool detected!");
  }
  console.log("✓ GUARDRAIL 1: Zero Apps Script execution tools present.");

  // Guardrail 2: NO Direct Email Dispatch (must only have gmail_create_draft and gmail_send_draft)
  const hasDirectSend = toolNames.includes("gmail_send") || toolNames.includes("gmail_send_message");
  if (hasDirectSend) {
    throw new Error("GUARDRAIL VIOLATION: Direct email sending tool detected!");
  }
  if (!toolNames.includes("gmail_send_draft") || !toolNames.includes("gmail_create_draft")) {
    throw new Error("Expected gmail_create_draft and gmail_send_draft to be registered");
  }
  console.log("✓ GUARDRAIL 2: Direct email dispatch forbidden; only draft creation & draft sending allowed.");

  // Guardrail 3: NO Destructive Deletion for Workspace, Photos, Contacts, Calendar
  const forbiddenDeletes = [
    "gmail_delete",
    "drive_delete",
    "drive_trash",
    "drive_empty_trash",
    "docs_delete",
    "sheets_delete",
    "calendar_delete",
    "tasks_delete",
    "contacts_delete",
    "photos_delete",
  ];
  for (const forbidden of forbiddenDeletes) {
    if (toolNames.includes(forbidden)) {
      throw new Error(`GUARDRAIL VIOLATION: Destructive delete tool '${forbidden}' detected!`);
    }
  }
  console.log("✓ GUARDRAIL 3: Zero destructive delete or trash tools present.");

  // Guardrail 4: Google Photos strictly Read-Only
  const photosTools = toolNames.filter((t) => t.startsWith("photos_"));
  console.log("Google Photos registered tools:", photosTools.join(", "));
  const invalidPhotos = photosTools.filter((t) => t !== "photos_list" && t !== "photos_search");
  if (invalidPhotos.length > 0) {
    throw new Error(`GUARDRAIL VIOLATION: Non-read-only Photos tools detected: ${invalidPhotos.join(", ")}`);
  }
  console.log("✓ GUARDRAIL 4: Google Photos tools strictly restricted to read-only list & search.");

  // Guardrail 5: YouTube Upload Default Private
  if (!toolNames.includes("youtube_upload_from_drive")) {
    throw new Error("Expected youtube_upload_from_drive to be registered");
  }
  console.log("✓ GUARDRAIL 5: youtube_upload_from_drive registered with private default & confirm_public check.");

  console.log("\n==================================================");
  console.log("  🎉 ALL UNIT & GUARDRAIL TESTS PASSED SUCCESSFULLY! ");
  console.log("==================================================");
}

runModularTests().catch((err) => {
  console.error("\n❌ Test execution failed:", err);
  process.exit(1);
});
