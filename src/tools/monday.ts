import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getMondayConfig() {
  const apiKey = process.env.MONDAY_API_KEY;
  if (!apiKey) {
    throw new Error("Missing MONDAY_API_KEY environment variable");
  }

  return {
    url: "https://api.monday.com/v2",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json",
      "API-Version": "2024-01",
    },
  };
}

export const mondayModule: ToolModule = {
  id: "monday",
  name: "monday.com API",
  description: "Work OS integration to manage boards, create items, and update columns",
  requiredEnv: ["MONDAY_API_KEY"],
  register: (server: McpServer) => {
    // Tool: monday_create_item
    server.tool(
      "monday_create_item",
      "Create a new item / pulse in a monday.com board",
      {
        board_id: z.union([z.string(), z.number()]).describe("The ID of the board"),
        item_name: z.string().describe("The name of the new item"),
        group_id: z.string().optional().describe("Optional group ID within the board"),
        column_values: z
          .union([z.string(), z.record(z.any())])
          .optional()
          .describe("Column values JSON string or object (e.g. {'status': {'label': 'Done'}})"),
      },
      async ({ board_id, item_name, group_id, column_values }) => {
        try {
          const { url, headers } = getMondayConfig();

          let colValsJson: string | undefined;
          if (column_values) {
            colValsJson =
              typeof column_values === "string"
                ? column_values
                : JSON.stringify(column_values);
          }

          const query = `
            mutation ($boardId: ID!, $groupId: String, $itemName: String!, $columnValues: JSON) {
              create_item (
                board_id: $boardId,
                group_id: $groupId,
                item_name: $itemName,
                column_values: $columnValues
              ) {
                id
                name
                board {
                  id
                  name
                }
                group {
                  id
                  title
                }
              }
            }
          `;

          const variables: Record<string, any> = {
            boardId: String(board_id),
            itemName: item_name,
          };
          if (group_id) variables.groupId = group_id;
          if (colValsJson) variables.columnValues = colValsJson;

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: { query, variables },
          });

          if (data.errors && data.errors.length > 0) {
            throw new Error(data.errors.map((e: any) => e.message).join(", "));
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    item: data.data?.create_item,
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
                text: `Failed to create item in monday.com: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: monday_update_column
    server.tool(
      "monday_update_column",
      "Update a column value for a specific item on a monday.com board",
      {
        board_id: z.union([z.string(), z.number()]).describe("The ID of the board"),
        item_id: z.union([z.string(), z.number()]).describe("The ID of the item to update"),
        column_id: z.string().describe("The column ID to change (e.g., 'status', 'text')"),
        value: z.string().describe("New column value (simple string or JSON value string)"),
      },
      async ({ board_id, item_id, column_id, value }) => {
        try {
          const { url, headers } = getMondayConfig();

          const query = `
            mutation ($boardId: ID!, $itemId: ID!, $columnId: String!, $value: String!) {
              change_simple_column_value (
                board_id: $boardId,
                item_id: $itemId,
                column_id: $columnId,
                value: $value
              ) {
                id
                name
              }
            }
          `;

          const variables = {
            boardId: String(board_id),
            itemId: String(item_id),
            columnId: column_id,
            value: value,
          };

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: { query, variables },
          });

          if (data.errors && data.errors.length > 0) {
            throw new Error(data.errors.map((e: any) => e.message).join(", "));
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    updatedItem: data.data?.change_simple_column_value,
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
                text: `Failed to update column in monday.com: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: monday_get_boards
    server.tool(
      "monday_get_boards",
      "Get a list of boards with columns and workspace details from monday.com",
      {
        limit: z.number().min(1).max(100).default(25).describe("Number of boards to retrieve (max 100)"),
        page: z.number().min(1).default(1).describe("Page number of results"),
        state: z
          .enum(["active", "archived", "all"])
          .default("active")
          .describe("Board state filter (default: 'active')"),
      },
      async ({ limit, page, state }) => {
        try {
          const { url, headers } = getMondayConfig();

          const query = `
            query ($limit: Int, $page: Int, $state: State) {
              boards (limit: $limit, page: $page, state: $state) {
                id
                name
                state
                workspace {
                  id
                  name
                }
                columns {
                  id
                  title
                  type
                }
              }
            }
          `;

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: {
              query,
              variables: {
                limit,
                page,
                state: state === "all" ? undefined : state,
              },
            },
          });

          if (data.errors && data.errors.length > 0) {
            throw new Error(data.errors.map((e: any) => e.message).join(", "));
          }

          const boards = data.data?.boards || [];

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: boards.length,
                    page,
                    boards,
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
                text: `Failed to fetch monday.com boards: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
