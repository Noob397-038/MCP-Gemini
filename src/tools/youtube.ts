import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";
import {
  hasGoogleAuth,
  getYouTubeClient,
  getYouTubeAnalyticsClient,
  getDriveClient,
} from "../auth/googleAuth.js";

export const youtubeModule: ToolModule = {
  id: "youtube",
  name: "YouTube Data & Analytics API",
  description: "YouTube Data v3, Uploads via Drive, Analytics reports, and YouTube Music playlist tools",
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"],
  isAvailable: () => hasGoogleAuth(),
  register: (server: McpServer) => {
    // ==========================================
    // 1. youtube_channel_info
    // ==========================================
    server.tool(
      "youtube_channel_info",
      "Fetch metadata, branding, subscriber count, view count, and statistics for a YouTube channel",
      {
        channelId: z.string().optional().describe("Channel ID (e.g. 'UC...')"),
        forHandle: z.string().optional().describe("Channel handle (e.g. '@mkbhd' or 'mkbhd')"),
      },
      async ({ channelId, forHandle }) => {
        try {
          const youtube = getYouTubeClient();
          const params: Record<string, any> = {
            part: ["snippet", "statistics", "contentDetails", "brandingSettings"],
          };

          if (channelId) {
            params.id = [channelId];
          } else if (forHandle) {
            const cleanHandle = forHandle.startsWith("@") ? forHandle : `@${forHandle}`;
            params.forHandle = cleanHandle;
          } else {
            params.mine = true;
          }

          const res = await youtube.channels.list(params);
          const channel = res.data.items?.[0];

          if (!channel) {
            return {
              isError: true,
              content: [{ type: "text", text: "No channel found matching the specified parameters." }],
            };
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    id: channel.id,
                    title: channel.snippet?.title,
                    description: channel.snippet?.description,
                    customUrl: channel.snippet?.customUrl,
                    publishedAt: channel.snippet?.publishedAt,
                    subscribers: channel.statistics?.subscriberCount,
                    totalViews: channel.statistics?.viewCount,
                    videoCount: channel.statistics?.videoCount,
                    hiddenSubscriberCount: channel.statistics?.hiddenSubscriberCount,
                    relatedPlaylists: channel.contentDetails?.relatedPlaylists,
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
            content: [{ type: "text", text: `Failed to fetch channel info: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 2. youtube_list_my_videos
    // ==========================================
    server.tool(
      "youtube_list_my_videos",
      "List videos uploaded to the authenticated user's YouTube channel",
      {
        maxResults: z.number().min(1).max(50).default(15).describe("Max videos to return (default: 15)"),
        pageToken: z.string().optional().describe("Next page token for pagination"),
      },
      async ({ maxResults, pageToken }) => {
        try {
          const youtube = getYouTubeClient();

          // 1. Get channel uploads playlist ID
          const channelRes = await youtube.channels.list({
            part: ["contentDetails"],
            mine: true,
          });

          const uploadsPlaylistId =
            channelRes.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;

          if (!uploadsPlaylistId) {
            throw new Error("Could not find uploads playlist for authenticated channel");
          }

          // 2. Fetch playlist items from uploads playlist
          const playlistRes = await youtube.playlistItems.list({
            part: ["snippet", "contentDetails", "status"],
            playlistId: uploadsPlaylistId,
            maxResults,
            pageToken,
          });

          const videos = (playlistRes.data.items || []).map((item) => ({
            videoId: item.contentDetails?.videoId,
            title: item.snippet?.title,
            description: item.snippet?.description,
            publishedAt: item.snippet?.publishedAt,
            privacyStatus: item.status?.privacyStatus,
            thumbnailUrl:
              item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.default?.url,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: videos.length,
                    nextPageToken: playlistRes.data.nextPageToken,
                    videos,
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
            content: [{ type: "text", text: `Failed to list videos: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 3. youtube_upload_from_drive (with strict safety guardrails)
    // ==========================================
    server.tool(
      "youtube_upload_from_drive",
      "Stream video file directly from Google Drive ID into YouTube. Defaults to private. Setting public REQUIRES confirm_public: true.",
      {
        driveFileId: z.string().describe("Google Drive file ID of the video file to upload"),
        title: z.string().describe("Title for the YouTube video"),
        description: z.string().optional().describe("Description for the YouTube video"),
        tags: z.array(z.string()).optional().describe("Array of video search tags"),
        categoryId: z.string().default("22").describe("YouTube category ID (default '22' - People & Blogs)"),
        privacyStatus: z
          .enum(["private", "unlisted", "public"])
          .default("private")
          .describe("Video visibility. DEFAULTS TO 'private'. 'public' requires confirm_public: true."),
        confirm_public: z
          .boolean()
          .default(false)
          .describe("MUST be set to true if attempting to set privacyStatus to 'public'"),
        publishAt: z
          .string()
          .optional()
          .describe("Optional scheduled release timestamp (ISO 8601). Requires privacyStatus='private'."),
      },
      async ({
        driveFileId,
        title,
        description,
        tags,
        categoryId,
        privacyStatus,
        confirm_public,
        publishAt,
      }) => {
        // Guardrail: public video upload protection
        if (privacyStatus === "public" && !confirm_public) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "SAFETY GUARDRAIL ENFORCED: Setting video privacyStatus to 'public' requires explicit parameter 'confirm_public: true'. Alternatively, upload as 'private' (default) or 'unlisted'.",
              },
            ],
          };
        }

        try {
          const drive = getDriveClient();
          const youtube = getYouTubeClient();

          // 1. Verify Drive file exists and get metadata
          const fileMeta = await drive.files.get({
            fileId: driveFileId,
            fields: "id, name, mimeType, size",
          });

          // 2. Fetch stream from Drive
          const driveStream = await drive.files.get(
            { fileId: driveFileId, alt: "media" },
            { responseType: "stream" }
          );

          // 3. Configure YouTube insert body
          const effectivePrivacy = publishAt ? "private" : privacyStatus;
          const statusObj: Record<string, any> = {
            privacyStatus: effectivePrivacy,
            selfDeclaredMadeForKids: false,
          };
          if (publishAt) {
            statusObj.publishAt = publishAt;
          }

          const uploadRes = await youtube.videos.insert({
            part: ["snippet", "status"],
            requestBody: {
              snippet: {
                title,
                description: description || "",
                tags: tags || [],
                categoryId,
              },
              status: statusObj,
            },
            media: {
              mimeType: fileMeta.data.mimeType || "video/*",
              body: driveStream.data,
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    videoId: uploadRes.data.id,
                    videoUrl: `https://www.youtube.com/watch?v=${uploadRes.data.id}`,
                    title,
                    privacyStatus: effectivePrivacy,
                    scheduledPublishAt: publishAt,
                    sourceDriveFile: {
                      id: driveFileId,
                      name: fileMeta.data.name,
                      mimeType: fileMeta.data.mimeType,
                    },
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
              { type: "text", text: `Failed to upload video from Drive: ${error.message || String(error)}` },
            ],
          };
        }
      }
    );

    // ==========================================
    // 4. youtube_update_video
    // ==========================================
    server.tool(
      "youtube_update_video",
      "Update title, description, tags, or category of an existing YouTube video",
      {
        videoId: z.string().describe("The ID of the video to update"),
        title: z.string().describe("Updated video title"),
        description: z.string().optional().describe("Updated video description"),
        tags: z.array(z.string()).optional().describe("Updated video tags"),
        categoryId: z.string().default("22").describe("Category ID (default: 22)"),
      },
      async ({ videoId, title, description, tags, categoryId }) => {
        try {
          const youtube = getYouTubeClient();
          const res = await youtube.videos.update({
            part: ["snippet"],
            requestBody: {
              id: videoId,
              snippet: {
                title,
                description: description || "",
                tags: tags || [],
                categoryId,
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
                    videoId: res.data.id,
                    title: res.data.snippet?.title,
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
            content: [{ type: "text", text: `Failed to update video: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 5. youtube_set_thumbnail_from_drive
    // ==========================================
    server.tool(
      "youtube_set_thumbnail_from_drive",
      "Set custom thumbnail for a YouTube video using an image file stored in Google Drive",
      {
        videoId: z.string().describe("YouTube video ID"),
        driveFileId: z.string().describe("Google Drive file ID of the thumbnail image"),
      },
      async ({ videoId, driveFileId }) => {
        try {
          const drive = getDriveClient();
          const youtube = getYouTubeClient();

          const driveStream = await drive.files.get(
            { fileId: driveFileId, alt: "media" },
            { responseType: "stream" }
          );

          const res = await youtube.thumbnails.set({
            videoId,
            media: {
              mimeType: "image/jpeg",
              body: driveStream.data,
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    videoId,
                    thumbnailUrls: res.data.items?.[0],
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
            content: [{ type: "text", text: `Failed to set thumbnail: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 6. youtube_update_channel (confirm: true required)
    // ==========================================
    server.tool(
      "youtube_update_channel",
      "Update channel branding/description. REQUIRES explicit confirm: true parameter.",
      {
        description: z.string().describe("New channel description/about text"),
        confirm: z.boolean().describe("Explicit confirmation boolean. MUST be set to true."),
      },
      async ({ description, confirm }) => {
        if (!confirm) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "SAFETY GUARDRAIL ENFORCED: Updating channel branding requires explicit confirmation. Set 'confirm: true' to apply channel modifications.",
              },
            ],
          };
        }

        try {
          const youtube = getYouTubeClient();
          const chRes = await youtube.channels.list({ part: ["brandingSettings"], mine: true });
          const ch = chRes.data.items?.[0];
          if (!ch?.id) throw new Error("Could not find authenticated channel");

          const brandingSettings = ch.brandingSettings || {};
          if (!brandingSettings.channel) brandingSettings.channel = {};
          brandingSettings.channel.description = description;

          const updateRes = await youtube.channels.update({
            part: ["brandingSettings"],
            requestBody: {
              id: ch.id,
              brandingSettings,
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    channelId: updateRes.data.id,
                    description: updateRes.data.brandingSettings?.channel?.description,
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
            content: [{ type: "text", text: `Failed to update channel: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 7. youtube_analytics_report
    // ==========================================
    server.tool(
      "youtube_analytics_report",
      "Fetch YouTube Analytics date-range reports for channel views, watch time, subscribers, etc.",
      {
        startDate: z.string().describe("Start date (YYYY-MM-DD, e.g. '2026-10-01')"),
        endDate: z.string().describe("End date (YYYY-MM-DD, e.g. '2026-11-01')"),
        metrics: z
          .string()
          .default("views,estimatedMinutesWatched,averageViewDuration,subscribersGained")
          .describe("Comma-separated metrics list (default: 'views,estimatedMinutesWatched,averageViewDuration,subscribersGained')"),
        dimensions: z
          .string()
          .optional()
          .describe("Optional dimensions (e.g. 'day' or 'video')"),
        filters: z.string().optional().describe("Optional filters (e.g. 'video==VIDEO_ID')"),
      },
      async ({ startDate, endDate, metrics, dimensions, filters }) => {
        try {
          const analytics = getYouTubeAnalyticsClient();
          const params: Record<string, any> = {
            ids: "channel==MINE",
            startDate,
            endDate,
            metrics,
          };
          if (dimensions) params.dimensions = dimensions;
          if (filters) params.filters = filters;

          const res = await analytics.reports.query(params);

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    columnHeaders: res.data.columnHeaders,
                    rows: res.data.rows || [],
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
              { type: "text", text: `Failed to fetch YouTube analytics: ${error.message || String(error)}` },
            ],
          };
        }
      }
    );

    // ==========================================
    // 8. YOUTUBE MUSIC WORKAROUND TOOLS
    // ==========================================

    // yt_music_create_playlist
    server.tool(
      "yt_music_create_playlist",
      "Create a playlist compatible with YouTube Music via YouTube Data API v3",
      {
        title: z.string().describe("Playlist title"),
        description: z.string().optional().describe("Playlist description"),
        privacyStatus: z.enum(["private", "unlisted", "public"]).default("private").describe("Privacy (default: 'private')"),
      },
      async ({ title, description, privacyStatus }) => {
        try {
          const youtube = getYouTubeClient();
          const res = await youtube.playlists.insert({
            part: ["snippet", "status"],
            requestBody: {
              snippet: {
                title,
                description: description || "Created via MCP-Gemini YouTube Music integration",
              },
              status: { privacyStatus },
            },
          });

          const playlistId = res.data.id;

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    playlistId,
                    youtubeUrl: `https://www.youtube.com/playlist?list=${playlistId}`,
                    youtubeMusicUrl: `https://music.youtube.com/playlist?list=${playlistId}`,
                    title: res.data.snippet?.title,
                    privacyStatus,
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
            content: [{ type: "text", text: `Failed to create YouTube Music playlist: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // yt_music_add_to_playlist
    server.tool(
      "yt_music_add_to_playlist",
      "Add a track / video ID to a YouTube Music playlist",
      {
        playlistId: z.string().describe("The ID of the playlist"),
        videoId: z.string().describe("The YouTube Music track or video ID to add"),
      },
      async ({ playlistId, videoId }) => {
        try {
          const youtube = getYouTubeClient();
          const res = await youtube.playlistItems.insert({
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

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    playlistItemId: res.data.id,
                    playlistId,
                    videoId,
                    title: res.data.snippet?.title,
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
            content: [{ type: "text", text: `Failed to add track to playlist: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
