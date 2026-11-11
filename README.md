# Modular Node.js TypeScript MCP Server (Express + HTTP/SSE)

A production-grade, modular [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server built with **Node.js**, **TypeScript**, and **Express**. It communicates over the official HTTP/SSE transport specification and is pre-configured for one-click deployment on **Railway**.

---

## 🌟 Key Architecture & Features

1. **Official MCP HTTP/SSE Transport**:
   - `GET /sse`: Establishes Server-Sent Events (SSE) stream, generating a unique `sessionId`.
   - `POST /messages?sessionId=:id`: Receives JSON-RPC messages and dispatches tool execution.
   - Per-session isolation preventing connection conflicts when multiple LLM clients connect concurrently.
2. **Dynamic Tool Loader (`src/tools/`)**:
   - Inspects environment variables upon startup and tool initialization.
   - Registers modules **only if all required environment variables exist**.
   - If an integration's credentials are not configured, it is cleanly skipped with an informative diagnostic log, ensuring the server boots reliably.
3. **10 Installed Apps Tool Modules**:
   - **YouTube Data API v3**: `youtube_subscribe`, `youtube_create_playlist`, `youtube_import_takeout`
   - **GitHub**: `github_create_issue`, `github_push_file`, `github_list_repos`
   - **Shopify Admin**: `shopify_get_orders`, `shopify_update_inventory`, `shopify_create_product`
   - **monday.com**: `monday_create_item`, `monday_update_column`, `monday_get_boards`
   - **Webflow**: `webflow_publish_site`, `webflow_update_cms_item`
   - **Wix**: `wix_create_contact`, `wix_update_inventory`, `wix_get_orders`
   - **Dropbox**: `dropbox_upload_file`, `dropbox_list_folder`
   - **Canva**: `canva_create_design_from_template`, `canva_export_asset`
   - **Google Business Profile**: `gbp_create_post`, `gbp_update_hours`
   - **Google Ads**: `google_ads_get_campaign_stats`, `google_ads_update_budget`
4. **Health Check & Diagnostics (`GET /health`)**:
   - Live uptime, memory usage, active SSE sessions, and real-time report of enabled vs. skipped modules with missing variables.
5. **Direct Takeout Ingest (`POST /api/ingest-takeout`)**:
   - Multipart file or JSON body upload for raw Google Takeout subscription/playlist dumps.
6. **Railway Ready**:
   - Multi-stage `Dockerfile`, `railway.json`, `Procfile`, and healthcheck probes.

---

## 📁 Project Structure

```
├── Dockerfile                   # Multi-stage Docker build for Railway
├── Procfile                     # Railway/Heroku process definition
├── railway.json                 # Railway service deployment configuration
├── package.json                 # Project dependencies and scripts
├── tsconfig.json                # TypeScript ES2022/NodeNext configuration
├── .dockerignore                # Container build exclusions
├── .gitignore                   # Git exclusions
├── .env.example                 # Environment variables template
├── tests/
│   └── test-server.ts           # Unit & integration test suite
└── src/
    ├── index.ts                 # Express server, SSE transport & routes
    ├── types.ts                 # ToolModule & ModuleStatus interfaces
    ├── utils/
    │   └── http.ts              # API request helper utility
    └── tools/                   # Dynamic tool modules
        ├── index.ts             # Dynamic Tool Loader & Module Registry
        ├── youtube.ts           # YouTube Data API v3 integration
        ├── github.ts            # GitHub REST API integration
        ├── shopify.ts           # Shopify Admin API integration
        ├── monday.ts            # monday.com GraphQL integration
        ├── webflow.ts           # Webflow REST API v2 integration
        ├── wix.ts               # Wix REST APIs integration
        ├── dropbox.ts           # Dropbox API v2 integration
        ├── canva.ts             # Canva Connect API integration
        ├── google-business.ts   # Google Business Profile integration
        └── google-ads.ts        # Google Ads API v17 integration
```

---

## 🔧 Environment Variables Reference

Provide only the variables for the modules you wish to enable:

| Module | Required Environment Variables | Description |
| :--- | :--- | :--- |
| **Server** | `PORT` (default 3000) | Port for Express HTTP/SSE listener |
| **YouTube** | `YOUTUBE_CLIENT_ID`<br>`YOUTUBE_CLIENT_SECRET`<br>`YOUTUBE_REFRESH_TOKEN` | OAuth2 credentials with automatic token refresh |
| **GitHub** | `GITHUB_PAT` | Personal Access Token with `repo` scope |
| **Shopify** | `SHOPIFY_ADMIN_API_TOKEN`<br>`SHOPIFY_SHOP_NAME` | Admin Access Token and shop name (`mystore.myshopify.com`) |
| **monday.com**| `MONDAY_API_KEY` | Personal API token |
| **Webflow** | `WEBFLOW_API_TOKEN` | v2 API Bearer token |
| **Wix** | `WIX_API_KEY`<br>`WIX_SITE_ID` | API Key and Wix Site UUID |
| **Dropbox** | `DROPBOX_ACCESS_TOKEN` | Dropbox OAuth2 access token |
| **Canva** | `CANVA_API_KEY` | Canva Connect integration API key |
| **Google Business** | `GOOGLE_BUSINESS_REFRESH_TOKEN` | Refresh token (can reuse YouTube client ID & secret) |
| **Google Ads** | `GOOGLE_ADS_DEVELOPER_TOKEN` | Ads developer token + OAuth credentials |

---

## 🛠️ Installed Apps Tool Modules & Schemas

### 1. YouTube Data API v3
- **`youtube_subscribe`**:
  - `channelId`: YouTube channel ID (e.g. `UC_x5XG1OV2P6uZZ5FSM9Ttw`)
  - `handle`: Channel handle (e.g. `@mkbhd` or `mkbhd`)
  - *Features*: Resolves handles to IDs; handles existing subscriptions gracefully without errors.
- **`youtube_create_playlist`**:
  - `title`: Playlist title
  - `description`: Playlist description
  - `videoIds`: Array of YouTube video IDs
  - `privacyStatus`: `"private" | "unlisted" | "public"` (default `"private"`)
- **`youtube_import_takeout`**:
  - `payload`: Parsed or raw JSON string of Google Takeout subscriptions or playlists
  - `delayMs`: Delay between requests in ms (default `500`) to respect quota

### 2. GitHub API
- **`github_create_issue`**:
  - `owner`, `repo`, `title`, `body`, `labels`, `assignees`
- **`github_push_file`**:
  - `owner`, `repo`, `path`, `message`, `content`, `branch`, `sha`, `isBase64`
  - *Features*: Automatically detects existing file SHA on branch if not supplied.
- **`github_list_repos`**:
  - `visibility` (`"all" | "public" | "private"`), `sort`, `per_page`, `page`

### 3. Shopify Admin API
- **`shopify_get_orders`**:
  - `status` (`"open" | "closed" | "cancelled" | "any"`), `limit`, `financial_status`, `fulfillment_status`
- **`shopify_update_inventory`**:
  - `inventory_item_id`, `location_id`, `available`
- **`shopify_create_product`**:
  - `title`, `body_html`, `vendor`, `product_type`, `price`, `sku`, `tags`, `status`

### 4. monday.com API
- **`monday_create_item`**:
  - `board_id`, `item_name`, `group_id`, `column_values` (JSON string or object)
- **`monday_update_column`**:
  - `board_id`, `item_id`, `column_id`, `value`
- **`monday_get_boards`**:
  - `limit`, `page`, `state` (`"active" | "archived" | "all"`)

### 5. Webflow API v2
- **`webflow_publish_site`**:
  - `site_id`, `custom_domains`, `publish_to_webflow_subdomain`
- **`webflow_update_cms_item`**:
  - `collection_id`, `item_id`, `field_data`, `is_draft`, `is_archived`

### 6. Wix REST APIs
- **`wix_create_contact`**:
  - `firstName`, `lastName`, `email`, `phone`, `company`, `labels`
- **`wix_update_inventory`**:
  - `inventoryItemId`, `inStock`, `quantity`
- **`wix_get_orders`**:
  - `limit`, `offset`

### 7. Dropbox API v2
- **`dropbox_upload_file`**:
  - `path`, `content`, `mode` (`"add" | "overwrite"`), `autorename`, `mute`, `isBase64`
- **`dropbox_list_folder`**:
  - `path`, `recursive`, `limit`

### 8. Canva Connect API
- **`canva_create_design_from_template`**:
  - `template_id`, `title`, `data` (autofill dictionary)
- **`canva_export_asset`**:
  - `design_id`, `format` (`"png" | "jpg" | "pdf" | "mp4" | "gif"`), `quality`

### 9. Google Business Profile API
- **`gbp_create_post`**:
  - `account_id`, `location_id`, `summary`, `topic_type`, `call_to_action`
- **`gbp_update_hours`**:
  - `account_id`, `location_id`, `periods` (array of opening/closing days and times)

### 10. Google Ads API
- **`google_ads_get_campaign_stats`**:
  - `customer_id`, `campaign_id`, `date_range` (`"LAST_7_DAYS"`, `"LAST_30_DAYS"`, etc.)
- **`google_ads_update_budget`**:
  - `customer_id`, `budget_id`, `amount_micros`

---

## 🚀 Local Development

1. **Clone & Install**:
   ```bash
   git clone <repo-url>
   cd modular-mcp-server
   npm install
   ```

2. **Configure Environment**:
   ```bash
   cp .env.example .env
   # Edit .env and supply tokens for desired modules
   ```

3. **Start Development Server**:
   ```bash
   npm run dev
   ```

4. **Run Tests**:
   ```bash
   npm test
   ```

5. **Build for Production**:
   ```bash
   npm run build
   npm start
   ```

---

## 🌐 Endpoints

- **`GET /`**: Server metadata and enabled/disabled module summary.
- **`GET /health`**: Health status endpoint for Railway probes.
- **`GET /sse`**: MCP SSE streaming endpoint.
- **`POST /messages?sessionId=:id`**: MCP client JSON-RPC endpoint.
- **`POST /api/ingest-takeout`**: Raw Takeout file upload (`file` multipart field) or JSON body.

---

## 🚂 Deployment on Railway

### Option A: Railway Git Deployment (Recommended)
1. Push this repository to GitHub or GitLab.
2. In Railway Dashboard, click **New Project** → **Deploy from GitHub repo**.
3. Railway automatically detects `Dockerfile` and `railway.json`.
4. Go to the project **Variables** tab in Railway and add your environment variables (e.g. `GITHUB_PAT`, `YOUTUBE_CLIENT_ID`, etc.).
5. Railway deploys the container and verifies health via `/health`.
6. Use the generated Railway URL (e.g., `https://your-service.up.railway.app/sse`) in your MCP clients!

### Option B: Railway CLI
```bash
# Install Railway CLI
npm i -g @railway/cli

# Login and link project
railway login
railway init
railway up
```

---

## 🔌 Connecting to MCP Clients

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "modular-apps": {
      "url": "https://your-railway-app.up.railway.app/sse"
    }
  }
}
```

### Cursor or any SSE-compatible Client
Set the SSE Endpoint to:
```
https://your-railway-app.up.railway.app/sse
```
