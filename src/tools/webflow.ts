import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getWebflowConfig() {
  const token = process.env.WEBFLOW_API_TOKEN;
  if (!token) {
    throw new Error("Missing WEBFLOW_API_TOKEN environment variable");
  }

  return {
    baseUrl: "https://api.webflow.com/v2",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  };
}

export const webflowModule: ToolModule = {
  id: "webflow",
  name: "Webflow API v2",
  description: "Publish Webflow sites and update CMS collection items",
  requiredEnv: ["WEBFLOW_API_TOKEN"],
  register: (server: McpServer) => {
    // Tool: webflow_publish_site
    server.tool(
      "webflow_publish_site",
      "Publish a Webflow site to its custom domains or webflow subdomain",
      {
        site_id: z.string().describe("The ID of the Webflow site to publish"),
        custom_domains: z
          .array(z.string())
          .optional()
          .describe("Array of custom domain IDs to publish to (e.g. ['64a...'])"),
        publish_to_webflow_subdomain: z
          .boolean()
          .default(true)
          .describe("Whether to publish to the default *.webflow.io subdomain"),
      },
      async ({ site_id, custom_domains, publish_to_webflow_subdomain }) => {
        try {
          const { baseUrl, headers } = getWebflowConfig();
          const url = `${baseUrl}/sites/${site_id}/publish`;

          const body: Record<string, any> = {
            publishToWebflowSubdomain: publish_to_webflow_subdomain,
          };
          if (custom_domains && custom_domains.length > 0) {
            body.customDomains = custom_domains;
          }

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    siteId: site_id,
                    message: "Site published successfully",
                    result: data,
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
                text: `Failed to publish Webflow site: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: webflow_update_cms_item
    server.tool(
      "webflow_update_cms_item",
      "Update field data of an existing CMS collection item in Webflow",
      {
        collection_id: z.string().describe("The ID of the CMS collection"),
        item_id: z.string().describe("The ID of the CMS item to update"),
        field_data: z.record(z.any()).describe("Object containing the CMS field key/value pairs to update"),
        is_draft: z.boolean().default(false).describe("Whether the item should be marked as draft"),
        is_archived: z.boolean().default(false).describe("Whether the item should be archived"),
      },
      async ({ collection_id, item_id, field_data, is_draft, is_archived }) => {
        try {
          const { baseUrl, headers } = getWebflowConfig();
          const url = `${baseUrl}/collections/${collection_id}/items/${item_id}`;

          const body = {
            fieldData: field_data,
            isDraft: is_draft,
            isArchived: is_archived,
          };

          const data = await apiRequest(url, {
            method: "PATCH",
            headers,
            body,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    itemId: data.id || item_id,
                    collectionId: collection_id,
                    item: data,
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
                text: `Failed to update Webflow CMS item: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
