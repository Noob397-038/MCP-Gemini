import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";
import { getAccessToken, apiRequest } from "../auth/googleAuth.js";

function getDeveloperToken(): string {
  const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  if (!devToken || devToken.trim() === "") {
    throw new Error("Missing GOOGLE_ADS_DEVELOPER_TOKEN environment variable");
  }
  return devToken.trim();
}

export const adsModule: ToolModule = {
  id: "ads",
  name: "Google Ads API",
  description: "Manage Google Ads accounts and campaign budgets",
  requiredEnv: ["GOOGLE_ADS_DEVELOPER_TOKEN"],
  isAvailable: () =>
    Boolean(process.env.GOOGLE_ADS_DEVELOPER_TOKEN && process.env.GOOGLE_ADS_DEVELOPER_TOKEN.trim() !== ""),
  register: (server: McpServer) => {
    // ==========================================
    // 1. google_ads_get_account_info
    // ==========================================
    server.tool(
      "google_ads_get_account_info",
      "Fetch Google Ads account structure and customer hierarchy",
      {
        customerId: z
          .string()
          .describe("10-digit Google Ads customer ID without hyphens (e.g. '1234567890')"),
      },
      async ({ customerId }) => {
        try {
          const devToken = getDeveloperToken();
          const accessToken = await getAccessToken();
          const cleanId = customerId.replace(/-/g, "");

          const query = `
            SELECT
              customer.id,
              customer.descriptive_name,
              customer.currency_code,
              customer.time_zone,
              customer.manager,
              customer.status
            FROM customer
            LIMIT 1
          `;

          const url = `https://googleads.googleapis.com/v17/customers/${cleanId}/googleAds:search`;
          const res = await apiRequest(url, {
            method: "POST",
            headers: {
              "developer-token": devToken,
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: { query },
          });

          const account = res.results?.[0]?.customer;

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    customerId: cleanId,
                    accountName: account?.descriptiveName,
                    currency: account?.currencyCode,
                    timeZone: account?.timeZone,
                    isManager: account?.manager,
                    status: account?.status,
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
            content: [{ type: "text", text: `Failed to fetch Google Ads account info: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 2. google_ads_update_budget (confirm: true required)
    // ==========================================
    server.tool(
      "google_ads_update_budget",
      "Modify a Google Ads campaign daily budget. REQUIRES explicit confirm: true parameter.",
      {
        customerId: z.string().describe("10-digit Google Ads customer ID"),
        budgetId: z.string().describe("The ID of the campaign budget to modify"),
        amountMicros: z
          .number()
          .positive()
          .describe("New daily budget in micros (e.g. 50000000 = $50.00 / day)"),
        confirm: z
          .boolean()
          .describe("Explicit confirmation boolean. MUST be set to true to update budget."),
      },
      async ({ customerId, budgetId, amountMicros, confirm }) => {
        if (!confirm) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `SAFETY GUARDRAIL ENFORCED: Modifying ad spend and budget requires explicit confirmation. Set 'confirm: true' to change budget ${budgetId} to ${amountMicros / 1_000_000} currency units.`,
              },
            ],
          };
        }

        try {
          const devToken = getDeveloperToken();
          const accessToken = await getAccessToken();
          const cleanId = customerId.replace(/-/g, "");

          const resourceName = `customers/${cleanId}/campaignBudgets/${budgetId}`;
          const url = `https://googleads.googleapis.com/v17/customers/${cleanId}/campaignBudgets:mutate`;

          const body = {
            operations: [
              {
                update: {
                  resourceName,
                  amountMicros: String(amountMicros),
                },
                updateMask: "amountMicros",
              },
            ],
          };

          const res = await apiRequest(url, {
            method: "POST",
            headers: {
              "developer-token": devToken,
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    resourceName,
                    amountMicros,
                    amountStandard: amountMicros / 1_000_000,
                    result: res,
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
            content: [{ type: "text", text: `Failed to update Google Ads budget: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
