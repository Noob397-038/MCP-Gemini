# Unified MCP-Gemini Server

A production-grade, modular [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server built with **Node.js**, **TypeScript**, and **Express**. It communicates over the MCP Streamable HTTP transport (`POST /mcp`), is protected by a fail-closed bearer token, and is pre-configured for one-click deployment on **Railway**.

This server is purpose-built to unify:
1. **All Google-Owned Apps** (Gmail, Drive, Docs, Sheets, Calendar, Tasks, Contacts, YouTube Data, Uploads, Analytics, YouTube Music, Google Photos, Google Business Profile, Google Ads, and Custom Search) via unified auto-refreshing OAuth2.
2. **GitHub REST API** (Repositories, Issues, Pull Requests, Workflows, Commits) via Octokit using `GITHUB_PAT`.

---

## 🔒 Hard Safety Guardrails (Zero-Tolerance Boundaries)

To prevent accidental data loss, spam, or unauthorized public publication, the server strictly enforces the following built-in safety boundaries:

1. **NO Apps Script Execution:** Google Apps Script execution, Macros, and script runner APIs are strictly prohibited and not implemented.
2. **NO Direct Email Dispatch:** Direct sending of emails is forbidden. Emails must first be created via `gmail_create_draft`. To send an existing draft via `gmail_send_draft`, the caller MUST provide explicit confirmation (`confirm: true`).
3. **NO Destructive Deletion:** Zero delete, trash, empty-trash, or wipe tools exist for Google Workspace, Photos, Contacts, or Calendar.
4. **NO Direct Photo Editing / Strictly Read-Only:** Google Photos tools are restricted exclusively to `photos_list` and `photos_search`. No upload, deletion, or photo editing tools are permitted.
5. **Private Video Defaults on YouTube:** All video uploads via `youtube_upload_from_drive` default to `privacyStatus: 'private'`. Setting visibility to `public` strictly requires explicit parameter `confirm_public: true`.
6. **Action Confirmations:** Modifying channel branding (`youtube_update_channel`), modifying Google Ads spend (`google_ads_update_budget`), publishing local business posts (`gbp_create_post`), or updating operating hours (`gbp_update_hours`) strictly require `confirm: true`.

---

## 🧠 NotebookLM / Gemini Workflow Strategy

> [!NOTE]
> **No Fragile Scraping:** The server deliberately avoids brittle web scraping or automated browser interactions with the NotebookLM web interface.
>
> **Recommended Production Workflow:**
> 1. Store your raw research, source documents, or notes in Google Drive using `drive_create_text_file` or `drive_search`.
> 2. In NotebookLM, select your Google Drive source files to generate a Video Overview / Audio Deep Dive.
> 3. Save the resulting generated overview video back into Google Drive.
> 4. Call `youtube_upload_from_drive` with the resulting `driveFileId`. It streams the video directly from Drive into YouTube with private visibility by default.

---

## 📋 Required GCP APIs & OAuth Playground Setup

To use Google services, enable the following APIs in your [Google Cloud Console](https://console.cloud.google.com/):

### 1. Enable APIs in Google Cloud Console
- **Gmail API** (`gmail.googleapis.com`)
- **Google Drive API** (`drive.googleapis.com`)
- **Google Docs API** (`docs.googleapis.com`)
- **Google Sheets API** (`sheets.googleapis.com`)
- **Google Calendar API** (`calendar-json.googleapis.com`)
- **Google Tasks API** (`tasks.googleapis.com`)
- **People API** (Google Contacts: `people.googleapis.com`)
- **YouTube Data API v3** (`youtube.googleapis.com`)
- **YouTube Analytics API** (`youtubeanalytics.googleapis.com`)
- **Photos Library API** (`photoslibrary.googleapis.com`)
- **Custom Search API** (`customsearch.googleapis.com`)
- **Google My Business API / Business Information API**
- **Google Ads API** (if utilizing Google Ads)

### 2. Generate Refresh Token via OAuth2 Playground
1. In Google Cloud Console, navigate to **APIs & Services** → **Credentials**.
2. Create an **OAuth 2.0 Client ID** (Web application).
3. Add `https://developers.google.com/oauthplayground` to **Authorized redirect URIs**.
4. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
5. Click the gear icon (⚙️) in the upper-right corner:
   - Check **Use your own OAuth credentials**.
   - Paste your `Client ID` and `Client Secret`.
6. Select or paste the required scopes:
   - `https://mail.google.com/`
   - `https://www.googleapis.com/auth/drive`
   - `https://www.googleapis.com/auth/documents`
   - `https://www.googleapis.com/auth/spreadsheets`
   - `https://www.googleapis.com/auth/calendar`
   - `https://www.googleapis.com/auth/tasks`
   - `https://www.googleapis.com/auth/contacts`
   - `https://www.googleapis.com/auth/youtube`
   - `https://www.googleapis.com/auth/youtube.upload`
   - `https://www.googleapis.com/auth/yt-analytics.readonly`
   - `https://www.googleapis.com/auth/photoslibrary.readonly`
   - `https://www.googleapis.com/auth/business.manage`
7. Click **Authorize APIs** and complete the Google account login.
8. Click **Exchange authorization code for tokens**.
9. Copy the **Refresh token** value. Use this for `GOOGLE_REFRESH_TOKEN` (or `YOUTUBE_REFRESH_TOKEN`).

---

## 🔧 Environment Variables Configuration

Configure the following variables in your Railway deployment or local `.env` file:

| Variable | Required / Fallback | Description |
| :--- | :--- | :--- |
| `PORT` | Optional (default: `3000`) | HTTP listening port |
| `MCP_AUTH_TOKEN` | **Required** | Shared secret clients must send. If unset, `/mcp` returns `503` (the server stays locked) |
| `GITHUB_PAT` | Required for GitHub | Personal Access Token with `repo`, `workflow` scopes |
| `GOOGLE_CLIENT_ID` | Fallback: `YOUTUBE_CLIENT_ID` | OAuth2 Client ID from Google Cloud Console |
| `GOOGLE_CLIENT_SECRET` | Fallback: `YOUTUBE_CLIENT_SECRET` | OAuth2 Client Secret from Google Cloud Console |
| `GOOGLE_REFRESH_TOKEN` | Fallback: `YOUTUBE_REFRESH_TOKEN` | OAuth2 Refresh Token with required scopes |
| `GOOGLE_SEARCH_API_KEY` | Required for Search | API Key for Custom Search JSON API |
| `GOOGLE_SEARCH_ENGINE_ID` | Required for Search | Programmable Search Engine CX identifier |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Optional for Google Ads | Approved Developer Token for Google Ads API |

---

## 🛠️ Complete Tool Index (51 Tools)

### 1. Google Workspace (`src/tools/workspace.ts`)
- **Gmail:**
  - `gmail_search`: Search emails using queries (e.g. `'is:unread from:boss'`).
  - `gmail_read`: Fetch message body, sender, recipient, and subject by ID.
  - `gmail_create_draft`: Compose email draft without dispatching.
  - `gmail_send_draft`: Send existing draft (**REQUIRES `confirm: true`**).
- **Drive:**
  - `drive_search`: Search files/folders with standard query strings.
  - `drive_read_text`: Export Docs/Sheets/TXT with safety size cap.
  - `drive_create_text_file`: Save text or markdown file to Drive.
  - `drive_create_folder`: Create a new folder in Drive.
- **Docs:**
  - `docs_create`: Create a new Google Document.
  - `docs_read`: Read structured document text.
  - `docs_append_text`: Append text content to document end.
- **Sheets:**
  - `sheets_create`: Create new spreadsheet with optional tabs.
  - `sheets_read`: Fetch cell range values (e.g. `'Sheet1!A1:D10'`).
  - `sheets_append`: Append row data to sheet.
  - `sheets_update`: Overwrite specific range cells.
- **Calendar:**
  - `calendar_list_events`: List upcoming events.
  - `calendar_create_event`: Create event (invites sent only if `sendInvites: true`).
  - `calendar_update_event`: Modify existing event time or summary.
- **Tasks:**
  - `tasks_list`: List task items.
  - `tasks_create`: Add a new task item with due date.
  - `tasks_complete`: Mark a task as completed.
- **Contacts:**
  - `contacts_search`: Search contacts by name or email.
  - `contacts_list`: List user contacts.
  - `contacts_create`: Add new contact card.
  - `contacts_update`: Update contact fields with ETag.

### 2. YouTube Data, Uploads, Analytics & Music (`src/tools/youtube.ts`)
- `youtube_channel_info`: Metadata, branding, subscriber and view stats.
- `youtube_list_my_videos`: List uploaded channel videos.
- `youtube_upload_from_drive`: Stream video directly from Google Drive ID to YouTube (`privacyStatus: 'private'` by default; `'public'` **REQUIRES `confirm_public: true`**; supports `publishAt` scheduled release).
- `youtube_update_video`: Edit title, description, or tags.
- `youtube_set_thumbnail_from_drive`: Set custom thumbnail from a Drive image ID.
- `youtube_update_channel`: Update channel description (**REQUIRES `confirm: true`**).
- `youtube_analytics_report`: Channel metrics/dimensions date-range reports.
- `yt_music_create_playlist`: Create YouTube Music playlist via Data API v3.
- `yt_music_add_to_playlist`: Add track/video ID to playlist.

### 3. Google Custom Search (`src/tools/search.ts`)
- `google_search`: Query the web via Google Custom Search JSON API.

### 4. Google Photos Read-Only (`src/tools/photos.ts`)
- `photos_list`: List user photos library with pagination.
- `photos_search`: Search photos by album, date range, or content category.

### 5. Google Ads (`src/tools/ads.ts`)
- `google_ads_get_account_info`: Retrieve account structure and customer hierarchy.
- `google_ads_update_budget`: Update campaign daily budget (**REQUIRES `confirm: true`**).

### 6. Google Business Profile (`src/tools/business.ts`)
- `gbp_list_locations`: List managed business locations.
- `gbp_create_post`: Publish local business post (**REQUIRES `confirm: true`**).
- `gbp_update_hours`: Modify business operating hours (**REQUIRES `confirm: true`**).

### 7. GitHub REST (`src/tools/github.ts`)
- `github_list_repos`: List user repositories.
- `github_get_repo`: Fetch repository metadata.
- `github_create_issue`: Create new issue with labels and assignees.
- `github_list_issues`: Query issues with state filters.
- `github_create_pull_request`: Open a pull request.
- `github_list_pull_requests`: List pull requests.
- `github_push_file`: Commit/update a file (auto-detects existing SHA).
- `github_list_workflows`: List GitHub Actions workflows.
- `github_trigger_workflow`: Dispatch a GitHub Actions workflow event.

---

## 🚀 Local Development

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env

# 3. Run unit & safety guardrail tests
npm test

# 4. Start local development server with watch mode
npm run dev

# 5. Build and run production server
npm run build
npm start
```

---

## 🚂 Railway Deployment Instructions

1. Push your repository to GitHub.
2. In [Railway](https://railway.com), click **New Project** → **Deploy from GitHub repo**.
3. Railway automatically detects `Dockerfile` and `railway.json` (with healthcheck pointing to `/health`).
4. In Railway project **Variables**, set:
   - `GITHUB_PAT`
   - `GOOGLE_CLIENT_ID` (or `YOUTUBE_CLIENT_ID`)
   - `GOOGLE_CLIENT_SECRET` (or `YOUTUBE_CLIENT_SECRET`)
   - `GOOGLE_REFRESH_TOKEN` (or `YOUTUBE_REFRESH_TOKEN`)
   - `GOOGLE_SEARCH_API_KEY` & `GOOGLE_SEARCH_ENGINE_ID` (if using search)
   - `GOOGLE_ADS_DEVELOPER_TOKEN` (if using Google Ads)
5. Deploy! Once running, copy your Railway service domain.

---

## 🔌 MCP Client Connection

The MCP endpoint is `POST /mcp`. Every request must carry `MCP_AUTH_TOKEN` as one of:

- `Authorization: Bearer <token>`
- `x-api-key: <token>`
- `?key=<token>` query parameter (for clients that cannot set headers)

Missing or wrong token returns `401`. A server with no token configured returns `503`.

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "mcp-gemini": {
      "url": "https://<your-railway-app>.up.railway.app/mcp",
      "headers": { "Authorization": "Bearer <your-MCP_AUTH_TOKEN>" }
    }
  }
}
```

### Cursor / Any Streamable-HTTP MCP client
Point the client at `https://<your-railway-app>.up.railway.app/mcp` and send the token as a header.

`GET /health` returns basic status; with the token it also lists enabled modules.

---

## 👤 Author

Syed Hasibul Alam Siam. Supply chain management graduate focused on AI and automation. [Portfolio](https://noob397-038.github.io/Hasibul_Alam_Siam/)

&copy; 2026 Syed Hasibul Alam Siam
