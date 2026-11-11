import { OAuth2Client } from "google-auth-library";
import { google } from "googleapis";

export interface GoogleCredentials {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
}

/**
 * Retrieve Google OAuth2 credentials with fallback handling:
 * GOOGLE_CLIENT_ID -> YOUTUBE_CLIENT_ID
 * GOOGLE_CLIENT_SECRET -> YOUTUBE_CLIENT_SECRET
 * GOOGLE_REFRESH_TOKEN -> YOUTUBE_REFRESH_TOKEN
 */
export function getGoogleCredentials(): GoogleCredentials {
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || process.env.YOUTUBE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN || process.env.YOUTUBE_REFRESH_TOKEN;

  return {
    clientId: clientId?.trim(),
    clientSecret: clientSecret?.trim(),
    refreshToken: refreshToken?.trim(),
  };
}

/**
 * Check if the minimum required Google OAuth2 credentials are present
 */
export function hasGoogleAuth(): boolean {
  const { clientId, clientSecret, refreshToken } = getGoogleCredentials();
  return Boolean(clientId && clientSecret && refreshToken);
}

let cachedOAuth2Client: OAuth2Client | null = null;

/**
 * Get or initialize the singleton OAuth2Client configured with auto-refresh
 */
export function getOAuth2Client(): OAuth2Client {
  const { clientId, clientSecret, refreshToken } = getGoogleCredentials();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Missing Google OAuth2 credentials. Please set GOOGLE_CLIENT_ID (or YOUTUBE_CLIENT_ID), GOOGLE_CLIENT_SECRET (or YOUTUBE_CLIENT_SECRET), and GOOGLE_REFRESH_TOKEN (or YOUTUBE_REFRESH_TOKEN)."
    );
  }

  if (cachedOAuth2Client) {
    return cachedOAuth2Client;
  }

  const oauth2Client = new google.auth.OAuth2(
    clientId,
    clientSecret,
    "https://developers.google.com/oauthplayground"
  );

  oauth2Client.setCredentials({
    refresh_token: refreshToken,
  });

  cachedOAuth2Client = oauth2Client;
  return oauth2Client;
}

/**
 * Get a fresh access token from the auto-refreshing OAuth2 client
 */
export async function getAccessToken(): Promise<string> {
  const client = getOAuth2Client();
  const tokenResponse = await client.getAccessToken();
  if (!tokenResponse.token) {
    throw new Error("Failed to retrieve Google access token using refresh token");
  }
  return tokenResponse.token;
}

/**
 * Generic HTTP request helper using native fetch
 */
export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}

export async function apiRequest<T = any>(
  url: string,
  options: RequestOptions = {}
): Promise<T> {
  const { method = "GET", headers = {}, body, timeoutMs = 30000 } = options;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const finalHeaders: Record<string, string> = { ...headers };
    let finalBody: any = undefined;

    if (body !== undefined) {
      if (typeof body === "string" || body instanceof Uint8Array || body instanceof Buffer) {
        finalBody = body;
      } else {
        finalBody = JSON.stringify(body);
        if (!finalHeaders["Content-Type"]) {
          finalHeaders["Content-Type"] = "application/json";
        }
      }
    }

    const response = await fetch(url, {
      method,
      headers: finalHeaders,
      body: finalBody,
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") || "";
    let data: any;

    if (contentType.includes("application/json")) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    if (!response.ok) {
      const errorMessage =
        typeof data === "object" && data !== null
          ? JSON.stringify(data)
          : String(data || response.statusText);
      throw new Error(`HTTP ${response.status} (${response.statusText}): ${errorMessage}`);
    }

    return data as T;
  } catch (error: any) {
    if (error.name === "AbortError") {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Typed Google Service Client Getters
export const getGmailClient = () => google.gmail({ version: "v1", auth: getOAuth2Client() });
export const getDriveClient = () => google.drive({ version: "v3", auth: getOAuth2Client() });
export const getDocsClient = () => google.docs({ version: "v1", auth: getOAuth2Client() });
export const getSheetsClient = () => google.sheets({ version: "v4", auth: getOAuth2Client() });
export const getCalendarClient = () => google.calendar({ version: "v3", auth: getOAuth2Client() });
export const getTasksClient = () => google.tasks({ version: "v1", auth: getOAuth2Client() });
export const getPeopleClient = () => google.people({ version: "v1", auth: getOAuth2Client() });
export const getYouTubeClient = () => google.youtube({ version: "v3", auth: getOAuth2Client() });
export const getYouTubeAnalyticsClient = () =>
  google.youtubeAnalytics({ version: "v2", auth: getOAuth2Client() });
