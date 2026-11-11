import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";
import { hasGoogleAuth, getAccessToken, apiRequest } from "../auth/googleAuth.js";

export const photosModule: ToolModule = {
  id: "photos",
  name: "Google Photos API (Read-Only)",
  description: "Strictly read-only access to browse, search, and list items in Google Photos Library",
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"],
  isAvailable: () => hasGoogleAuth(),
  register: (server: McpServer) => {
    // ==========================================
    // 1. photos_list (Read-Only)
    // ==========================================
    server.tool(
      "photos_list",
      "List media items from the user's Google Photos library (Read-Only)",
      {
        pageSize: z.number().min(1).max(100).default(25).describe("Max items to return (default: 25)"),
        pageToken: z.string().optional().describe("Pagination token"),
      },
      async ({ pageSize, pageToken }) => {
        try {
          const accessToken = await getAccessToken();
          const params = new URLSearchParams({ pageSize: String(pageSize) });
          if (pageToken) params.set("pageToken", pageToken);

          const url = `https://photoslibrary.googleapis.com/v1/mediaItems?${params.toString()}`;
          const res = await apiRequest(url, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
          });

          const mediaItems = (res.mediaItems || []).map((item: any) => ({
            id: item.id,
            description: item.description,
            productUrl: item.productUrl,
            baseUrl: item.baseUrl,
            mimeType: item.mimeType,
            mediaMetadata: item.mediaMetadata,
            filename: item.filename,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: mediaItems.length,
                    nextPageToken: res.nextPageToken,
                    mediaItems,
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
            content: [{ type: "text", text: `Failed to list Google Photos: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 2. photos_search (Read-Only)
    // ==========================================
    server.tool(
      "photos_search",
      "Search Google Photos by album ID, date filters, or content category (Read-Only)",
      {
        albumId: z.string().optional().describe("Filter by Google Photos Album ID"),
        startDate: z
          .string()
          .optional()
          .describe("Start date filter in YYYY-MM-DD format (e.g. '2026-01-01')"),
        endDate: z
          .string()
          .optional()
          .describe("End date filter in YYYY-MM-DD format (e.g. '2026-11-01')"),
        category: z
          .enum([
            "LANDSCAPES",
            "RECEIPTS",
            "CITYSCAPES",
            "LANDMARKS",
            "SELFIES",
            "PEOPLE",
            "PETS",
            "DOCUMENTS",
            "FOOD",
            "TRAVEL",
          ])
          .optional()
          .describe("Optional content category filter"),
        pageSize: z.number().min(1).max(100).default(25).describe("Max items to return (default: 25)"),
        pageToken: z.string().optional().describe("Pagination token"),
      },
      async ({ albumId, startDate, endDate, category, pageSize, pageToken }) => {
        try {
          const accessToken = await getAccessToken();
          const searchPayload: Record<string, any> = {
            pageSize,
          };
          if (pageToken) searchPayload.pageToken = pageToken;
          if (albumId) searchPayload.albumId = albumId;

          const filters: Record<string, any> = {};

          if (startDate || endDate) {
            const dateRanges: any[] = [];
            const parseDate = (d: string) => {
              const [year, month, day] = d.split("-").map(Number);
              return { year, month, day };
            };

            const range: Record<string, any> = {};
            if (startDate) range.startDate = parseDate(startDate);
            if (endDate) range.endDate = parseDate(endDate);
            dateRanges.push(range);
            filters.dateFilter = { ranges: dateRanges };
          }

          if (category) {
            filters.contentFilter = {
              includedContentCategories: [category],
            };
          }

          if (Object.keys(filters).length > 0) {
            searchPayload.filters = filters;
          }

          const url = "https://photoslibrary.googleapis.com/v1/mediaItems:search";
          const res = await apiRequest(url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: searchPayload,
          });

          const mediaItems = (res.mediaItems || []).map((item: any) => ({
            id: item.id,
            description: item.description,
            productUrl: item.productUrl,
            baseUrl: item.baseUrl,
            mimeType: item.mimeType,
            mediaMetadata: item.mediaMetadata,
            filename: item.filename,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: mediaItems.length,
                    nextPageToken: res.nextPageToken,
                    mediaItems,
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
            content: [{ type: "text", text: `Failed to search Google Photos: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
