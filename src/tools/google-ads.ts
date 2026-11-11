import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

async function getGoogleAdsAuth(): Promise<{ developerToken: string; accessToken: string }> {
  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  if (!developerToken) {
    throw new Error("Missing GOOGLE_ADS_DEVELOPER_TOKEN environment variable");
  }

  // Check if static or direct access token provided
  if (process.env.GOOGLE_ADS_ACCESS_TOKEN) {
    return {
      developerToken,
      accessToken: process.env.GOOGLE_ADS_ACCESS_TOKEN,
    };
  }

  // Otherwise, refresh token flow
  const refreshToken =
    process.env.GOOGLE_ADS_REFRESH_TOKEN ||
    process.env.GOOGLE_BUSINESS_REFRESH_TOKEN ||
    process.env.YOUTUBE_REFRESH_TOKEN;

  const clientId =
    process.env.GOOGLE_ADS_CLIENT_ID ||
    process.env.GOOGLE_CLIENT_ID ||
    process.env.YOUTUBE_CLIENT_ID;

  const clientSecret =
    process.env.GOOGLE_ADS_CLIENT_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.YOUTUBE_CLIENT_SECRET;

  if (refreshToken && clientId && clientSecret) {
    const oauth2Client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      "https://developers.google.com/oauthplayground"
    );
    oauth2Client.setCredentials({ refresh_token: refreshToken });
    const { token } = await oauth2Client.getAccessToken();
    if (token) {
      return { developerToken, accessToken: token };
    }
  }

  throw new Error(
    "Missing OAuth credentials for Google Ads API. Please provide GOOGLE_ADS_ACCESS_TOKEN or (GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET)."
  );
}

export const googleAdsModule: ToolModule = {
  id: "google_ads",
  name: "Google Ads API",
  description: "Retrieve campaign performance stats and update daily budgets using Google Ads API v17",
  requiredEnv: ["GOOGLE_ADS_DEVELOPER_TOKEN"],
  register: (server: McpServer) => {
    // Tool: google_ads_get_campaign_stats
    server.tool(
      "google_ads_get_campaign_stats",
      "Query campaign performance metrics (clicks, impressions, cost, conversions) via GAQL",
      {
        customer_id: z
          .string()
          .describe("Google Ads 10-digit customer ID without hyphens (e.g. '1234567890')"),
        campaign_id: z
          .string()
          .optional()
          .describe("Optional campaign ID to filter results"),
        date_range: z
          .enum([
            "TODAY",
            "YESTERDAY",
            "LAST_7_DAYS",
            "LAST_14_DAYS",
            "LAST_30_DAYS",
            "THIS_MONTH",
            "LAST_MONTH",
          ])
          .default("LAST_30_DAYS")
          .describe("Predefined date range for stats (default: 'LAST_30_DAYS')"),
      },
      async ({ customer_id, campaign_id, date_range }) => {
        try {
          const { developerToken, accessToken } = await getGoogleAdsAuth();
          const cleanCustomerId = customer_id.replace(/-/g, "");

          let gaqlQuery = `
            SELECT
              campaign.id,
              campaign.name,
              campaign.status,
              campaign_budget.amount_micros,
              metrics.impressions,
              metrics.clicks,
              metrics.ctr,
              metrics.average_cpc,
              metrics.cost_micros,
              metrics.conversions
            FROM campaign
            WHERE segments.date DURING ${date_range}
          `;

          if (campaign_id) {
            gaqlQuery += ` AND campaign.id = ${campaign_id}`;
          }

          gaqlQuery += ` ORDER BY metrics.impressions DESC LIMIT 50`;

          const url = `https://googleads.googleapis.com/v17/customers/${cleanCustomerId}/googleAds:search`;

          const data = await apiRequest(url, {
            method: "POST",
            headers: {
              "developer-token": developerToken,
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: {
              query: gaqlQuery.trim(),
            },
          });

          const campaigns = (data.results || []).map((row: any) => ({
            id: row.campaign?.id,
            name: row.campaign?.name,
            status: row.campaign?.status,
            dailyBudget: row.campaignBudget?.amountMicros
              ? Number(row.campaignBudget.amountMicros) / 1_000_000
              : null,
            impressions: Number(row.metrics?.impressions || 0),
            clicks: Number(row.metrics?.clicks || 0),
            ctr: (Number(row.metrics?.ctr || 0) * 100).toFixed(2) + "%",
            cost: (Number(row.metrics?.costMicros || 0) / 1_000_000).toFixed(2),
            conversions: Number(row.metrics?.conversions || 0),
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    customerId: cleanCustomerId,
                    dateRange: date_range,
                    count: campaigns.length,
                    campaigns,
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
                text: `Failed to query Google Ads stats: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: google_ads_update_budget
    server.tool(
      "google_ads_update_budget",
      "Update a Google Ads campaign daily budget in micros",
      {
        customer_id: z.string().describe("10-digit Google Ads customer ID"),
        budget_id: z.string().describe("The ID of the campaign budget to update"),
        amount_micros: z
          .number()
          .positive()
          .describe("New daily budget in micros (e.g. 50000000 = $50.00 / day)"),
      },
      async ({ customer_id, budget_id, amount_micros }) => {
        try {
          const { developerToken, accessToken } = await getGoogleAdsAuth();
          const cleanCustomerId = customer_id.replace(/-/g, "");
          const resourceName = `customers/${cleanCustomerId}/campaignBudgets/${budget_id}`;

          const url = `https://googleads.googleapis.com/v17/customers/${cleanCustomerId}/campaignBudgets:mutate`;

          const body = {
            operations: [
              {
                update: {
                  resourceName,
                  amountMicros: String(amount_micros),
                },
                updateMask: "amountMicros",
              },
            ],
          };

          const data = await apiRequest(url, {
            method: "POST",
            headers: {
              "developer-token": developerToken,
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
                    amountMicros: amount_micros,
                    amountCurrency: amount_micros / 1_000_000,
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
                text: `Failed to update Google Ads budget: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
