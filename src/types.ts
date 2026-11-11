import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface ToolModule {
  id: string;
  name: string;
  description: string;
  requiredEnv: string[];
  register: (server: McpServer) => void;
}

export interface ModuleStatus {
  id: string;
  name: string;
  enabled: boolean;
  missingEnv: string[];
  description: string;
}
