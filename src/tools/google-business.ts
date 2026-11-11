import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

async function getGoogleBusinessAccessToken(): Promise<string> {
  const refreshToken = process.env.GOOGLE_BUSINESS_REFRESH_TOKEN;
  if (!refreshToken) {
    throw new Error("Missing GOOGLE_BUSINESS_REFRESH_TOKEN environment variable");
  }

  const clientId =
    process.env.GOOGLE_BUSINESS_CLIENT_ID ||
    process.env.GOOGLE_CLIENT_ID ||
    process.env.YOUTUBE_CLIENT_ID;

  const clientSecret =
    process.env.GOOGLE_BUSINESS_CLIENT_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.YOUTUBE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error(
      "Missing Google OAuth client credentials (GOOGLE_BUSINESS_CLIENT_ID / GOOGLE_CLIENT_ID / YOUTUBE_CLIENT_ID)"
    );
  }

  const oauth2Client = new google.auth.OAuth2(
    clientId,
    clientSecret,
    "https://developers.google.com/oauthplayground"
  );

  oauth2Client.setCredentials({
    refresh_token: refreshToken,
  });

  const { token } = await oauth2Client.getAccessToken();
  if (!token) {
    throw new Error("Failed to acquire Google access token from refresh token");
  }

  return token;
}

export const googleBusinessModule: ToolModule = {
  id: "google_business",
  name: "Google Business Profile API",
  description: "Create local posts and update operating hours for Google Business Profile locations",
  requiredEnv: ["GOOGLE_BUSINESS_REFRESH_TOKEN"],
  register: (server: McpServer) => {
    // Tool: gbp_create_post
    server.tool(
      "gbp_create_post",
      "Create a local post / update on a Google Business Profile location",
      {
        account_id: z.string().describe("Google Business Profile Account ID (e.g. '104829102...')"),
        location_id: z.string().describe("Google Business Profile Location ID (e.g. '82910291...')"),
        summary: z.string().describe("Text content or announcement of the local post"),
        topic_type: z
          .enum(["STANDARD", "EVENT", "OFFER", "ALERT"])
          .default("STANDARD")
          .describe("Type of post (default: 'STANDARD')"),
        call_to_action: z
          .object({
            actionType: z.enum(["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"]),
            url: z.string(),
          })
          .optional()
          .describe("Optional Call To Action button for the post"),
      },
      async ({ account_id, location_id, summary, topic_type, call_to_action }) => {
        try {
          const accessToken = await getGoogleBusinessAccessToken();
          const cleanAccountId = account_id.replace(/^accounts\//, "");
          const cleanLocationId = location_id.replace(/^locations\//, "");

          const url = `https://mybusiness.googleapis.com/v4/accounts/${cleanAccountId}/locations/${cleanLocationId}/localPosts`;

          const localPost: Record<string, any> = {
            languageCode: "en",
            summary,
            topicType: topic_type,
          };

          if (call_to_action) {
            localPost.callToAction = {
              actionType: call_to_action.actionType,
              url: call_to_action.url,
            };
          }

          const data = await apiRequest(url, {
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
                    name: data.name,
                    state: data.state,
                    searchUrl: data.searchUrl,
                    summary: data.summary,
                    createdTime: data.createTime,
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
                text: `Failed to create Google Business post: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: gbp_update_hours
    server.tool(
      "gbp_update_hours",
      "Update operating business hours for a Google Business Profile location",
      {
        account_id: z.string().describe("Google Business Profile Account ID"),
        location_id: z.string().describe("Google Business Profile Location ID"),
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
              openTime: z.string().describe("Opening time in 24-hr format (e.g. '09:00')"),
              closeDay: z.enum([
                "MONDAY",
                "TUESDAY",
                "WEDNESDAY",
                "THURSDAY",
                "FRIDAY",
                "SATURDAY",
                "SUNDAY",
              ]),
              closeTime: z.string().describe("Closing time in 24-hr format (e.g. '17:00')"),
            })
          )
          .describe("Array of weekly opening periods"),
      },
      async ({ account_id, location_id, periods }) => {
        try {
          const accessToken = await getGoogleBusinessAccessToken();
          const cleanAccountId = account_id.replace(/^accounts\//, "");
          const cleanLocationId = location_id.replace(/^locations\//, "");

          // Format periods for Google Business API
          const formattedPeriods = periods.map((p) => {
            const [openHours, openMinutes] = p.openTime.split(":").map(Number);
            const [closeHours, closeMinutes] = p.closeTime.split(":").map(Number);

            return {
              openDay: p.openDay,
              openTime: {
                hours: openHours || 0,
                minutes: openMinutes || 0,
              },
              closeDay: p.closeDay,
              closeTime: {
                hours: closeHours || 0,
                minutes: closeMinutes || 0,
              },
            };
          });

          // Primary URL (MyBusiness Information API v1) with fallback
          const url = `https://mybusinessbusinessinformation.googleapis.com/v1/locations/${cleanLocationId}?updateMask=regularHours`;

          const body = {
            regularHours: {
              periods: formattedPeriods,
            },
          };

          let data: any;
          try {
            data = await apiRequest(url, {
              method: "PATCH",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body,
            });
          } catch {
            // Fallback to v4 endpoint
            const fallbackUrl = `https://mybusiness.googleapis.com/v4/accounts/${cleanAccountId}/locations/${cleanLocationId}?updateMask=regularHours`;
            data = await apiRequest(fallbackUrl, {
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
                    regularHours: data.regularHours || body.regularHours,
                    message: "Operating hours updated successfully",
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
                text: `Failed to update Google Business hours: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
