import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule, ModuleStatus } from "../types.js";

import { youtubeModule } from "./youtube.js";
import { githubModule } from "./github.js";
import { shopifyModule } from "./shopify.js";
import { mondayModule } from "./monday.js";
import { webflowModule } from "./webflow.js";
import { wixModule } from "./wix.js";
import { dropboxModule } from "./dropbox.js";
import { canvaModule } from "./canva.js";
import { googleBusinessModule } from "./google-business.js";
import { googleAdsModule } from "./google-ads.js";

export const allModules: ToolModule[] = [
  youtubeModule,
  githubModule,
  shopifyModule,
  mondayModule,
  webflowModule,
  wixModule,
  dropboxModule,
  canvaModule,
  googleBusinessModule,
  googleAdsModule,
];

/**
 * Check which environment variables are missing for a given module
 */
export function getMissingEnv(mod: ToolModule): string[] {
  return mod.requiredEnv.filter((envVar) => {
    const val = process.env[envVar];
    return !val || val.trim() === "";
  });
}

/**
 * Determine if a module is eligible for registration based on presence of all required env vars
 */
export function isModuleEnabled(mod: ToolModule): boolean {
  return getMissingEnv(mod).length === 0;
}

/**
 * Get the current registration status of all tool modules
 */
export function getModulesStatus(): ModuleStatus[] {
  return allModules.map((mod) => {
    const missing = getMissingEnv(mod);
    return {
      id: mod.id,
      name: mod.name,
      description: mod.description,
      enabled: missing.length === 0,
      missingEnv: missing,
    };
  });
}

/**
 * Dynamically register modules only if their environment variables exist
 */
export function registerDynamicTools(server: McpServer): {
  registeredCount: number;
  totalModules: number;
  enabledModules: string[];
  skippedModules: string[];
} {
  let registeredCount = 0;
  const enabledModules: string[] = [];
  const skippedModules: string[] = [];

  for (const mod of allModules) {
    const missing = getMissingEnv(mod);
    if (missing.length === 0) {
      try {
        mod.register(server);
        registeredCount++;
        enabledModules.push(mod.id);
        console.log(`[ToolLoader] [ENABLED] Module registered: '${mod.name}' (${mod.id})`);
      } catch (err: any) {
        console.error(`[ToolLoader] [ERROR] Failed to register module '${mod.name}':`, err);
      }
    } else {
      skippedModules.push(mod.id);
      console.log(
        `[ToolLoader] [SKIPPED] Module '${mod.name}' (${mod.id}) - Missing environment variables: ${missing.join(", ")}`
      );
    }
  }

  return {
    registeredCount,
    totalModules: allModules.length,
    enabledModules,
    skippedModules,
  };
}
