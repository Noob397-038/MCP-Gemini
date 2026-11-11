import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";

export function hasSearchConfig(): boolean {
  return Boolean(
    process.env.GOOGLE_SEARCH_API_KEY &&
      process.env.GOOGLE_SEARCH_API_KEY.trim() !== "" &&
      process.env.GOOGLE_SEARCH_ENGINE_ID &&
      process.env.GOOGLE_SEARCH_ENGINE_ID.trim() !== ""
  );
}

export const searchModule: ToolModule = {
  id: "search",
  name: "Google Custom Search API",
  description: "Web and image search capabilities via Google Custom Search JSON API",
  requiredEnv: ["GOOGLE_SEARCH_API_KEY", "GOOGLE_SEARCH_ENGINE_ID"],
  isAvailable: () => hasSearchConfig(),
  register: (server: McpServer) => {
    server.tool(
      "google_search",
      "Query the web using Google Custom Search JSON API. Requires GOOGLE_SEARCH_API_KEY and GOOGLE_SEARCH_ENGINE_ID.",
      {
        query: z.string().describe("Search query terms"),
        num: z.number().min(1).max(10).default(10).describe("Number of search results to return (max 10)"),
        start: z.number().min(1).default(1).describe("Search index offset for pagination"),
      },
      async ({ query, num, start }) => {
        const apiKey = process.env.GOOGLE_SEARCH_API_KEY?.trim();
        const cx = process.env.GOOGLE_SEARCH_ENGINE_ID?.trim();

        if (!apiKey || !cx) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "CONFIGURATION ERROR: Google Search requires both GOOGLE_SEARCH_API_KEY and GOOGLE_SEARCH_ENGINE_ID environment variables to be configured in your deployment.",
              },
            ],
          };
        }

        try {
          const customsearch = google.customsearch("v1");
          const res = await customsearch.cse.list({
            auth: apiKey,
            cx,
            q: query,
            num,
            start,
          });

          const items = (res.data.items || []).map((item) => ({
            title: item.title,
            link: item.link,
            snippet: item.snippet,
            displayLink: item.displayLink,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    query,
                    totalResults: res.data.searchInformation?.totalResults,
                    searchTime: res.data.searchInformation?.searchTime,
                    results: items,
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
            content: [{ type: "text", text: `Google Search request failed: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
