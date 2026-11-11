import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";
import { hasGoogleAuth, getAccessToken, apiRequest } from "../auth/googleAuth.js";

export const businessModule: ToolModule = {
  id: "business",
  name: "Google Business Profile API",
  description: "Manage Google Business locations, publish local posts, and update operating hours",
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"],
  isAvailable: () =>
    hasGoogleAuth() ||
    Boolean(process.env.GOOGLE_BUSINESS_REFRESH_TOKEN && process.env.GOOGLE_BUSINESS_REFRESH_TOKEN.trim() !== ""),
  register: (server: McpServer) => {
    // ==========================================
    // 1. gbp_list_locations
    // ==========================================
    server.tool(
      "gbp_list_locations",
      "List managed business locations for a Google Business Profile account",
      {
        accountId: z.string().describe("Google Business Profile Account ID (e.g. '104829102...')"),
        pageSize: z.number().min(1).max(100).default(20).describe("Max locations to retrieve"),
      },
      async ({ accountId, pageSize }) => {
        try {
          const accessToken = await getAccessToken();
          const cleanAccountId = accountId.replace(/^accounts\//, "");

          const url = `https://mybusinessbusinessinformation.googleapis.com/v1/accounts/${cleanAccountId}/locations?pageSize=${pageSize}&readMask=name,title,storefrontAddress,regularHours`;

          let res: any;
          try {
            res = await apiRequest(url, {
              method: "GET",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
            });
          } catch {
            const fallbackUrl = `https://mybusinessaccountmanagement.googleapis.com/v1/accounts/${cleanAccountId}/locations?pageSize=${pageSize}`;
            res = await apiRequest(fallbackUrl, {
              method: "GET",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
            });
          }

          const locations = (res.locations || []).map((loc: any) => ({
            name: loc.name,
            title: loc.title,
            address: loc.storefrontAddress,
            regularHours: loc.regularHours,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    accountId: cleanAccountId,
                    count: locations.length,
                    locations,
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
            content: [{ type: "text", text: `Failed to list GBP locations: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 2. gbp_create_post (confirm: true required)
    // ==========================================
    server.tool(
      "gbp_create_post",
      "Publish a post/update on a Google Business Profile location. REQUIRES explicit confirm: true parameter.",
      {
        accountId: z.string().describe("Google Business Profile Account ID"),
        locationId: z.string().describe("Location ID"),
        summary: z.string().describe("Text content or announcement of the local post"),
        topicType: z
          .enum(["STANDARD", "EVENT", "OFFER", "ALERT"])
          .default("STANDARD")
          .describe("Post category (default: 'STANDARD')"),
        callToAction: z
          .object({
            actionType: z.enum(["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"]),
            url: z.string(),
          })
          .optional()
          .describe("Optional call to action link"),
        confirm: z
          .boolean()
          .describe("Explicit confirmation boolean. MUST be set to true to publish."),
      },
      async ({ accountId, locationId, summary, topicType, callToAction, confirm }) => {
        if (!confirm) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "SAFETY GUARDRAIL ENFORCED: Publishing a public business update requires explicit confirmation. Set 'confirm: true' to publish this post.",
              },
            ],
          };
        }

        try {
          const accessToken = await getAccessToken();
          const cleanAccountId = accountId.replace(/^accounts\//, "");
          const cleanLocationId = locationId.replace(/^locations\//, "");

          const url = `https://mybusiness.googleapis.com/v4/accounts/${cleanAccountId}/locations/${cleanLocationId}/localPosts`;

          const localPost: Record<string, any> = {
            languageCode: "en",
            summary,
            topicType,
          };

          if (callToAction) {
            localPost.callToAction = {
              actionType: callToAction.actionType,
              url: callToAction.url,
            };
          }

          const res = await apiRequest(url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: localPost,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    name: res.name,
                    state: res.state,
                    searchUrl: res.searchUrl,
                    summary: res.summary,
                    createTime: res.createTime,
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
            content: [{ type: "text", text: `Failed to create GBP post: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 3. gbp_update_hours (confirm: true required)
    // ==========================================
    server.tool(
      "gbp_update_hours",
      "Modify business operating hours for a Google Business Profile location. REQUIRES explicit confirm: true parameter.",
      {
        accountId: z.string().describe("Google Business Profile Account ID"),
        locationId: z.string().describe("Location ID"),
        periods: z
          .array(
            z.object({
              openDay: z.enum([
                "MONDAY",
                "TUESDAY",
                "WEDNESDAY",
                "THURSDAY",
                "FRIDAY",
                "SATURDAY",
                "SUNDAY",
              ]),
              openTime: z.string().describe("Opening time (HH:MM in 24-hr format, e.g. '09:00')"),
              closeDay: z.enum([
                "MONDAY",
                "TUESDAY",
                "WEDNESDAY",
                "THURSDAY",
                "FRIDAY",
                "SATURDAY",
                "SUNDAY",
              ]),
              closeTime: z.string().describe("Closing time (HH:MM in 24-hr format, e.g. '17:00')"),
            })
          )
          .describe("Array of weekly opening and closing periods"),
        confirm: z
          .boolean()
          .describe("Explicit confirmation boolean. MUST be set to true to update hours."),
      },
      async ({ accountId, locationId, periods, confirm }) => {
        if (!confirm) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "SAFETY GUARDRAIL ENFORCED: Updating public operating hours requires explicit confirmation. Set 'confirm: true' to apply operating hours changes.",
              },
            ],
          };
        }

        try {
          const accessToken = await getAccessToken();
          const cleanAccountId = accountId.replace(/^accounts\//, "");
          const cleanLocationId = locationId.replace(/^locations\//, "");

          const formattedPeriods = periods.map((p) => {
            const [openHours, openMinutes] = p.openTime.split(":").map(Number);
            const [closeHours, closeMinutes] = p.closeTime.split(":").map(Number);

            return {
              openDay: p.openDay,
              openTime: { hours: openHours || 0, minutes: openMinutes || 0 },
              closeDay: p.closeDay,
              closeTime: { hours: closeHours || 0, minutes: closeMinutes || 0 },
            };
          });

          const url = `https://mybusinessbusinessinformation.googleapis.com/v1/locations/${cleanLocationId}?updateMask=regularHours`;

          const body = {
            regularHours: {
              periods: formattedPeriods,
            },
          };

          let res: any;
          try {
            res = await apiRequest(url, {
              method: "PATCH",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body,
            });
          } catch {
            const fallbackUrl = `https://mybusiness.googleapis.com/v4/accounts/${cleanAccountId}/locations/${cleanLocationId}?updateMask=regularHours`;
            res = await apiRequest(fallbackUrl, {
              method: "PATCH",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body,
            });
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    locationId: cleanLocationId,
                    regularHours: res.regularHours || body.regularHours,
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
            content: [{ type: "text", text: `Failed to update GBP hours: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
