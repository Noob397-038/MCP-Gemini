import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";

function getYouTubeClient() {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Missing YouTube OAuth credentials. Ensure YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, and YOUTUBE_REFRESH_TOKEN are set."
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

  return google.youtube({ version: "v3", auth: oauth2Client });
}

async function resolveChannelId(
  youtube: ReturnType<typeof google.youtube>,
  channelId?: string,
  handle?: string
): Promise<string> {
  if (channelId && channelId.trim().length > 0) {
    const trimmed = channelId.trim();
    if (!trimmed.startsWith("@")) {
      return trimmed;
    }
    handle = trimmed;
  }

  if (handle && handle.trim().length > 0) {
    let cleanHandle = handle.trim();
    if (!cleanHandle.startsWith("@")) {
      cleanHandle = `@${cleanHandle}`;
    }

    try {
      const res = await youtube.channels.list({
        part: ["id", "snippet"],
        forHandle: cleanHandle,
      });

      const items = res.data.items;
      if (items && items.length > 0 && items[0].id) {
        return items[0].id;
      }
    } catch {
      // Fallback to search if forHandle fails or is unsupported
    }

    const searchRes = await youtube.search.list({
      part: ["snippet"],
      q: cleanHandle,
      type: ["channel"],
      maxResults: 1,
    });

    const searchItems = searchRes.data.items;
    if (searchItems && searchItems.length > 0 && searchItems[0].snippet?.channelId) {
      return searchItems[0].snippet.channelId;
    }

    throw new Error(`Could not resolve YouTube channel for handle: ${handle}`);
  }

  throw new Error("Either 'channelId' or 'handle' must be provided.");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const youtubeModule: ToolModule = {
  id: "youtube",
  name: "YouTube Data API v3",
  description: "Manage YouTube subscriptions, playlists, and Google Takeout imports",
  requiredEnv: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN"],
  register: (server: McpServer) => {
    // Tool: youtube_subscribe
    server.tool(
      "youtube_subscribe",
      "Subscribe to a YouTube channel by channelId (UC...) or handle (@handle)",
      {
        channelId: z
          .string()
          .optional()
          .describe("YouTube channel ID (e.g., 'UC_x5XG1OV2P6uZZ5FSM9Ttw')"),
        handle: z
          .string()
          .optional()
          .describe("YouTube handle with or without @ (e.g., '@mkbhd' or 'mkbhd')"),
      },
      async ({ channelId, handle }) => {
        try {
          const youtube = getYouTubeClient();
          const targetChannelId = await resolveChannelId(youtube, channelId, handle);

          const res = await youtube.subscriptions.insert({
            part: ["snippet"],
            requestBody: {
              snippet: {
                resourceId: {
                  kind: "youtube#channel",
                  channelId: targetChannelId,
                },
              },
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    message: `Subscribed successfully to channel ${targetChannelId}`,
                    subscriptionId: res.data.id,
                    channelId: targetChannelId,
                    title: res.data.snippet?.title,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (error: any) {
          // Check for duplicate subscription
          if (
            error?.errors?.some((e: any) => e.reason === "subscriptionDuplicate") ||
            error?.message?.includes("subscriptionDuplicate")
          ) {
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(
                    {
                      success: true,
                      message: `Already subscribed to channel ${channelId || handle}`,
                      channelId,
                      handle,
                      alreadySubscribed: true,
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          }

          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Failed to subscribe: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: youtube_create_playlist
    server.tool(
      "youtube_create_playlist",
      "Create a YouTube playlist with a title, description, and list of video IDs",
      {
        title: z.string().describe("Title of the playlist"),
        description: z
          .string()
          .optional()
          .describe("Description for the playlist"),
        videoIds: z
          .array(z.string())
          .describe("Array of YouTube video IDs to add to the playlist"),
        privacyStatus: z
          .enum(["private", "unlisted", "public"])
          .default("private")
          .describe("Privacy status of the playlist (default: private)"),
      },
      async ({ title, description = "", videoIds, privacyStatus }) => {
        try {
          const youtube = getYouTubeClient();

          // 1. Create playlist
          const playlistRes = await youtube.playlists.insert({
            part: ["snippet", "status"],
            requestBody: {
              snippet: {
                title,
                description,
              },
              status: {
                privacyStatus,
              },
            },
          });

          const playlistId = playlistRes.data.id;
          if (!playlistId) {
            throw new Error("Playlist creation did not return a playlist ID");
          }

          const addedVideos: string[] = [];
          const failedVideos: Array<{ videoId: string; error: string }> = [];

          // 2. Add videos sequentially with polite delay
          for (const videoId of videoIds) {
            try {
              await youtube.playlistItems.insert({
                part: ["snippet"],
                requestBody: {
                  snippet: {
                    playlistId,
                    resourceId: {
                      kind: "youtube#video",
                      videoId,
                    },
                  },
                },
              });
              addedVideos.push(videoId);
              await sleep(300); // 300ms delay between items
            } catch (err: any) {
              failedVideos.push({ videoId, error: err.message || String(err) });
            }
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    playlistId,
                    playlistUrl: `https://www.youtube.com/playlist?list=${playlistId}`,
                    title,
                    privacyStatus,
                    totalRequested: videoIds.length,
                    addedCount: addedVideos.length,
                    failedCount: failedVideos.length,
                    addedVideos,
                    failedVideos,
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
                text: `Failed to create playlist: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: youtube_import_takeout
    server.tool(
      "youtube_import_takeout",
      "Batch process Google Takeout subscriptions or playlists JSON payload with rate-limiting delays",
      {
        payload: z
          .union([z.string(), z.array(z.any()), z.record(z.any())])
          .describe("Parsed or raw JSON string of Google Takeout subscriptions or playlists"),
        delayMs: z
          .number()
          .min(200)
          .default(500)
          .describe("Delay in milliseconds between YouTube API calls to avoid rate limits (default: 500ms)"),
      },
      async ({ payload, delayMs }) => {
        try {
          const youtube = getYouTubeClient();

          let data: any = payload;
          if (typeof payload === "string") {
            data = JSON.parse(payload);
          }

          // Extract subscription channel list from various Takeout structures
          const targetChannels: Array<{ channelId: string; title?: string }> = [];

          let items: any[] = [];
          if (Array.isArray(data)) {
            items = data;
          } else if (Array.isArray(data.subscriptions)) {
            items = data.subscriptions;
          } else if (Array.isArray(data.items)) {
            items = data.items;
          }

          for (const item of items) {
            let channelId =
              item.channelId ||
              item["Channel Id"] ||
              item.snippet?.resourceId?.channelId ||
              item.contentDetails?.totalItemCount?.channelId ||
              item.id;

            if (!channelId && item["Channel Url"]) {
              const match = item["Channel Url"].match(/channel\/(UC[a-zA-Z0-9_-]+)/);
              if (match) channelId = match[1];
            }

            const title =
              item.title ||
              item["Channel Title"] ||
              item.snippet?.title ||
              undefined;

            if (channelId && typeof channelId === "string") {
              targetChannels.push({ channelId: channelId.trim(), title });
            }
          }

          if (targetChannels.length === 0) {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: "No valid channels found in the provided Takeout payload.",
                },
              ],
            };
          }

          const results = {
            total: targetChannels.length,
            succeeded: 0,
            duplicates: 0,
            failed: 0,
            details: [] as Array<{ channelId: string; title?: string; status: string; error?: string }>,
          };

          for (const target of targetChannels) {
            try {
              await youtube.subscriptions.insert({
                part: ["snippet"],
                requestBody: {
                  snippet: {
                    resourceId: {
                      kind: "youtube#channel",
                      channelId: target.channelId,
                    },
                  },
                },
              });
              results.succeeded++;
              results.details.push({
                channelId: target.channelId,
                title: target.title,
                status: "subscribed",
              });
            } catch (err: any) {
              if (
                err?.errors?.some((e: any) => e.reason === "subscriptionDuplicate") ||
                err?.message?.includes("subscriptionDuplicate")
              ) {
                results.duplicates++;
                results.details.push({
                  channelId: target.channelId,
                  title: target.title,
                  status: "already_subscribed",
                });
              } else {
                results.failed++;
                results.details.push({
                  channelId: target.channelId,
                  title: target.title,
                  status: "failed",
                  error: err.message || String(err),
                });
              }
            }

            await sleep(delayMs);
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(results, null, 2),
              },
            ],
          };
        } catch (error: any) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Failed to import Takeout: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
