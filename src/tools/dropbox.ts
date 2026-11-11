import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getDropboxToken() {
  const token = process.env.DROPBOX_ACCESS_TOKEN;
  if (!token) {
    throw new Error("Missing DROPBOX_ACCESS_TOKEN environment variable");
  }
  return token;
}

export const dropboxModule: ToolModule = {
  id: "dropbox",
  name: "Dropbox API v2",
  description: "Upload files and list folders in Dropbox storage",
  requiredEnv: ["DROPBOX_ACCESS_TOKEN"],
  register: (server: McpServer) => {
    // Tool: dropbox_upload_file
    server.tool(
      "dropbox_upload_file",
      "Upload a file to Dropbox storage",
      {
        path: z.string().describe("Path in Dropbox where file should be saved (e.g. '/reports/summary.txt')"),
        content: z.string().describe("File content to upload (text or base64)"),
        isBase64: z.boolean().default(false).describe("Whether content is base64 encoded"),
        mode: z.enum(["add", "overwrite"]).default("add").describe("Upload write mode (default: 'add')"),
        autorename: z.boolean().default(true).describe("Whether to automatically rename on conflict"),
        mute: z.boolean().default(false).describe("Whether to mute desktop notifications"),
      },
      async ({ path, content, isBase64, mode, autorename, mute }) => {
        try {
          const token = getDropboxToken();
          const cleanPath = path.startsWith("/") ? path : `/${path}`;

          const fileBuffer = isBase64
            ? Buffer.from(content, "base64")
            : Buffer.from(content, "utf-8");

          const dropboxArgs = JSON.stringify({
            path: cleanPath,
            mode,
            autorename,
            mute,
            strict_conflict: false,
          });

          const data = await apiRequest("https://content.dropboxapi.com/2/files/upload", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Dropbox-API-Arg": dropboxArgs,
              "Content-Type": "application/octet-stream",
            },
            body: fileBuffer,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    name: data.name,
                    pathDisplay: data.path_display,
                    id: data.id,
                    size: data.size,
                    clientModified: data.client_modified,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (error: any) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Failed to upload file to Dropbox: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: dropbox_list_folder
    server.tool(
      "dropbox_list_folder",
      "List contents of a Dropbox folder",
      {
        path: z.string().default("").describe("Folder path in Dropbox (use empty string '' or '/' for root folder)"),
        recursive: z.boolean().default(false).describe("Whether to list subfolders recursively"),
        limit: z.number().min(1).max(2000).default(100).describe("Max entries to return (max 2000)"),
      },
      async ({ path, recursive, limit }) => {
        try {
          const token = getDropboxToken();
          const cleanPath = path === "/" ? "" : path;

          const data = await apiRequest("https://api.dropboxapi.com/2/files/list_folder", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: {
              path: cleanPath,
              recursive,
              limit,
            },
          });

          const entries = (data.entries || []).map((entry: any) => ({
            tag: entry[".tag"],
            name: entry.name,
            pathDisplay: entry.path_display,
            id: entry.id,
            size: entry.size,
            clientModified: entry.client_modified,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: entries.length,
                    hasMore: data.has_more,
                    cursor: data.cursor,
                    entries,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (error: any) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Failed to list Dropbox folder: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
