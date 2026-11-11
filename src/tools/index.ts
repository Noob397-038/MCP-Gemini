import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface ToolModule {
  id: string;
  name: string;
  description: string;
  requiredEnv: string[];
  isAvailable: () => boolean;
  register: (server: McpServer) => void;
}

export interface ModuleStatus {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  requiredEnv: string[];
  missingEnv: string[];
}

import { workspaceModule } from "./workspace.js";
import { youtubeModule } from "./youtube.js";
import { searchModule } from "./search.js";
import { photosModule } from "./photos.js";
import { adsModule } from "./ads.js";
import { businessModule } from "./business.js";
import { githubModule } from "./github.js";

export const allModules: ToolModule[] = [
  workspaceModule,
  youtubeModule,
  searchModule,
  photosModule,
  adsModule,
  businessModule,
  githubModule,
];

/**
 * Determine which environment variables are missing for a given module,
 * accounting for Google OAuth fallback variables.
 */
export function getMissingEnvForModule(mod: ToolModule): string[] {
  if (mod.isAvailable()) {
    return [];
  }

  const missing: string[] = [];
  for (const envVar of mod.requiredEnv) {
    if (envVar === "GOOGLE_CLIENT_ID") {
      if (!process.env.GOOGLE_CLIENT_ID && !process.env.YOUTUBE_CLIENT_ID) {
        missing.push("GOOGLE_CLIENT_ID (or YOUTUBE_CLIENT_ID)");
      }
    } else if (envVar === "GOOGLE_CLIENT_SECRET") {
      if (!process.env.GOOGLE_CLIENT_SECRET && !process.env.YOUTUBE_CLIENT_SECRET) {
        missing.push("GOOGLE_CLIENT_SECRET (or YOUTUBE_CLIENT_SECRET)");
      }
    } else if (envVar === "GOOGLE_REFRESH_TOKEN") {
      if (!process.env.GOOGLE_REFRESH_TOKEN && !process.env.YOUTUBE_REFRESH_TOKEN) {
        missing.push("GOOGLE_REFRESH_TOKEN (or YOUTUBE_REFRESH_TOKEN)");
      }
    } else {
      const val = process.env[envVar];
      if (!val || val.trim() === "") {
        missing.push(envVar);
      }
    }
  }

  return missing;
}

/**
 * Get the status of all tool modules
 */
export function getModulesStatus(): ModuleStatus[] {
  return allModules.map((mod) => {
    const enabled = mod.isAvailable();
    const missing = enabled ? [] : getMissingEnvForModule(mod);
    return {
      id: mod.id,
      name: mod.name,
      description: mod.description,
      enabled,
      requiredEnv: mod.requiredEnv,
      missingEnv: missing,
    };
  });
}

/**
 * Dynamically register modules only if their environment variables / availability check passes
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
    if (mod.isAvailable()) {
      try {
        mod.register(server);
        registeredCount++;
        enabledModules.push(mod.id);
        console.log(`[ToolLoader] [ENABLED] Module registered: '${mod.name}' (${mod.id})`);
      } catch (err: any) {
        console.error(`[ToolLoader] [ERROR] Failed to register module '${mod.name}':`, err);
      }
    } else {
      const missing = getMissingEnvForModule(mod);
      skippedModules.push(mod.id);
      console.log(
        `[ToolLoader] [SKIPPED] Module '${mod.name}' (${mod.id}) - Missing credentials: ${missing.join(", ")}`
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
