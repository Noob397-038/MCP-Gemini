import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";
import {
  hasGoogleAuth,
  getGmailClient,
  getDriveClient,
  getDocsClient,
  getSheetsClient,
  getCalendarClient,
  getTasksClient,
  getPeopleClient,
} from "../auth/googleAuth.js";

/**
 * Helper to encode email headers & body to standard base64url RFC 2822
 */
function createRawEmail(options: {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
}): string {
  const lines: string[] = [
    `To: ${options.to}`,
    `Subject: ${options.subject}`,
    "Content-Type: text/plain; charset=utf-8",
    "MIME-Version: 1.0",
  ];
  if (options.cc) lines.push(`Cc: ${options.cc}`);
  if (options.bcc) lines.push(`Bcc: ${options.bcc}`);
  lines.push("", options.body);

  const rawMessage = lines.join("\r\n");
  return Buffer.from(rawMessage, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Helper to decode base64url body data from Gmail message parts
 */
function decodeBase64Url(data?: string | null): string {
  if (!data) return "";
  const standardBase64 = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(standardBase64, "base64").toString("utf-8");
}

export const workspaceModule: ToolModule = {
  id: "workspace",
  name: "Google Workspace API",
  description: "Unified tools for Gmail, Drive, Docs, Sheets, Calendar, Tasks, and Contacts",
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"],
  isAvailable: () => hasGoogleAuth(),
  register: (server: McpServer) => {
    // ==========================================
    // 1. GMAIL TOOLS
    // ==========================================

    // gmail_search
    server.tool(
      "gmail_search",
      "Search Gmail messages by query terms or standard Gmail filters (e.g. 'is:unread', 'from:user@example.com')",
      {
        q: z.string().describe("Gmail search query string (e.g. 'is:unread label:INBOX')"),
        maxResults: z.number().min(1).max(50).default(10).describe("Maximum results to return (default: 10)"),
      },
      async ({ q, maxResults }) => {
        try {
          const gmail = getGmailClient();
          const listRes = await gmail.users.messages.list({
            userId: "me",
            q,
            maxResults,
          });

          const messages = listRes.data.messages || [];
          const details: Array<{ id: string; threadId: string; snippet?: string }> = [];

          for (const m of messages.slice(0, 10)) {
            if (!m.id) continue;
            try {
              const msg = await gmail.users.messages.get({
                userId: "me",
                id: m.id,
                format: "minimal",
              });
              details.push({
                id: m.id,
                threadId: m.threadId || "",
                snippet: msg.data.snippet || undefined,
              });
            } catch {
              details.push({ id: m.id, threadId: m.threadId || "" });
            }
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    query: q,
                    resultCount: messages.length,
                    estimatedTotal: listRes.data.resultSizeEstimate,
                    messages: details,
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
            content: [{ type: "text", text: `Failed to search Gmail: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // gmail_read
    server.tool(
      "gmail_read",
      "Read a specific Gmail message body, headers, and sender details by message ID",
      {
        messageId: z.string().describe("The ID of the Gmail message to read"),
      },
      async ({ messageId }) => {
        try {
          const gmail = getGmailClient();
          const res = await gmail.users.messages.get({
            userId: "me",
            id: messageId,
            format: "full",
          });

          const headers = res.data.payload?.headers || [];
          const getHeader = (name: string) =>
            headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value;

          let bodyText = "";
          const parts = res.data.payload?.parts;
          if (parts && parts.length > 0) {
            for (const part of parts) {
              if (part.mimeType === "text/plain" && part.body?.data) {
                bodyText += decodeBase64Url(part.body.data);
              }
            }
          } else if (res.data.payload?.body?.data) {
            bodyText = decodeBase64Url(res.data.payload.body.data);
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    id: res.data.id,
                    threadId: res.data.threadId,
                    from: getHeader("from"),
                    to: getHeader("to"),
                    subject: getHeader("subject"),
                    date: getHeader("date"),
                    snippet: res.data.snippet,
                    body: bodyText || res.data.snippet || "",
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
            content: [{ type: "text", text: `Failed to read Gmail message: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // gmail_create_draft
    server.tool(
      "gmail_create_draft",
      "Create a new email draft in Gmail without sending it",
      {
        to: z.string().describe("Recipient email address"),
        subject: z.string().describe("Subject line of the email"),
        body: z.string().describe("Plain text body of the email"),
        cc: z.string().optional().describe("Optional CC email address"),
        bcc: z.string().optional().describe("Optional BCC email address"),
      },
      async ({ to, subject, body, cc, bcc }) => {
        try {
          const gmail = getGmailClient();
          const raw = createRawEmail({ to, subject, body, cc, bcc });

          const draft = await gmail.users.drafts.create({
            userId: "me",
            requestBody: {
              message: { raw },
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    draftId: draft.data.id,
                    messageId: draft.data.message?.id,
                    recipient: to,
                    subject,
                    status: "draft_created",
                    note: "To send this draft, call 'gmail_send_draft' with confirm: true.",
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
            content: [{ type: "text", text: `Failed to create Gmail draft: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // gmail_send_draft (Hard Safety Guardrail: confirm: true required)
    server.tool(
      "gmail_send_draft",
      "Send an existing Gmail draft. REQUIRES explicit confirm: true parameter to dispatch.",
      {
        draftId: z.string().describe("The ID of the existing draft to send"),
        confirm: z
          .boolean()
          .describe("Explicit confirmation boolean. MUST be set to true to send the draft."),
      },
      async ({ draftId, confirm }) => {
        if (!confirm) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `SAFETY GUARDRAIL ENFORCED: Sending email requires explicit confirmation. Please confirm with the user and call 'gmail_send_draft' with 'confirm: true' to dispatch draft '${draftId}'.`,
              },
            ],
          };
        }

        try {
          const gmail = getGmailClient();
          const sendRes = await gmail.users.drafts.send({
            userId: "me",
            requestBody: {
              id: draftId,
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    messageId: sendRes.data.id,
                    threadId: sendRes.data.threadId,
                    status: "sent",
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
            content: [{ type: "text", text: `Failed to send draft: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 2. GOOGLE DRIVE TOOLS
    // ==========================================

    // drive_search
    server.tool(
      "drive_search",
      "Search files and folders in Google Drive using standard query terms (e.g. name contains 'test')",
      {
        query: z.string().describe("Drive search query (e.g. 'name contains \"Budget\" and trashed = false')"),
        pageSize: z.number().min(1).max(100).default(20).describe("Max results (default: 20)"),
        orderBy: z.string().default("modifiedTime desc").describe("Sort order"),
      },
      async ({ query, pageSize, orderBy }) => {
        try {
          const drive = getDriveClient();
          const res = await drive.files.list({
            q: query,
            pageSize,
            orderBy,
            fields: "files(id, name, mimeType, webViewLink, size, modifiedTime)",
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: res.data.files?.length || 0,
                    files: res.data.files || [],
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
            content: [{ type: "text", text: `Failed to search Drive: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // drive_read_text (with size cap enforcement)
    server.tool(
      "drive_read_text",
      "Export Google Docs, Sheets, or plain text files from Drive as raw text (enforces 500KB size cap)",
      {
        fileId: z.string().describe("The Google Drive file ID"),
        maxBytes: z
          .number()
          .default(500000)
          .describe("Maximum bytes to read before truncating (default: 500,000)"),
      },
      async ({ fileId, maxBytes }) => {
        try {
          const drive = getDriveClient();
          const meta = await drive.files.get({
            fileId,
            fields: "id, name, mimeType, size",
          });

          const mimeType = meta.data.mimeType || "";
          let text = "";

          if (mimeType === "application/vnd.google-apps.document") {
            const exp = await drive.files.export(
              { fileId, mimeType: "text/plain" },
              { responseType: "text" }
            );
            text = String(exp.data);
          } else if (mimeType === "application/vnd.google-apps.spreadsheet") {
            const exp = await drive.files.export(
              { fileId, mimeType: "text/csv" },
              { responseType: "text" }
            );
            text = String(exp.data);
          } else {
            const exp = await drive.files.get(
              { fileId, alt: "media" },
              { responseType: "text" }
            );
            text = String(exp.data);
          }

          let truncated = false;
          if (text.length > maxBytes) {
            text = text.slice(0, maxBytes) + `\n\n[TRUNCATED: Exceeded ${maxBytes} byte safety limit]`;
            truncated = true;
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    fileId,
                    name: meta.data.name,
                    mimeType,
                    sizeBytes: text.length,
                    truncated,
                    content: text,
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
            content: [{ type: "text", text: `Failed to read Drive file text: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // drive_create_text_file
    server.tool(
      "drive_create_text_file",
      "Save text content to a new file in Google Drive",
      {
        name: z.string().describe("File name with extension (e.g. 'summary.txt' or 'report.md')"),
        content: z.string().describe("Text content to store in the file"),
        folderId: z.string().optional().describe("Optional parent folder ID in Drive"),
        mimeType: z.string().default("text/plain").describe("MIME type (default: 'text/plain')"),
      },
      async ({ name, content, folderId, mimeType }) => {
        try {
          const drive = getDriveClient();
          const fileMetadata: Record<string, any> = { name, mimeType };
          if (folderId) {
            fileMetadata.parents = [folderId];
          }

          const res = await drive.files.create({
            requestBody: fileMetadata,
            media: {
              mimeType,
              body: content,
            },
            fields: "id, name, mimeType, webViewLink",
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    fileId: res.data.id,
                    name: res.data.name,
                    webViewLink: res.data.webViewLink,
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
            content: [{ type: "text", text: `Failed to create Drive file: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // drive_create_folder
    server.tool(
      "drive_create_folder",
      "Create a new directory / folder in Google Drive",
      {
        name: z.string().describe("Name of the folder to create"),
        parentFolderId: z.string().optional().describe("Optional parent folder ID"),
      },
      async ({ name, parentFolderId }) => {
        try {
          const drive = getDriveClient();
          const fileMetadata: Record<string, any> = {
            name,
            mimeType: "application/vnd.google-apps.folder",
          };
          if (parentFolderId) {
            fileMetadata.parents = [parentFolderId];
          }

          const res = await drive.files.create({
            requestBody: fileMetadata,
            fields: "id, name, webViewLink",
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    folderId: res.data.id,
                    name: res.data.name,
                    webViewLink: res.data.webViewLink,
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
            content: [{ type: "text", text: `Failed to create Drive folder: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 3. GOOGLE DOCS TOOLS
    // ==========================================

    // docs_create
    server.tool(
      "docs_create",
      "Create a new Google Document with an optional title and initial content",
      {
        title: z.string().describe("Title of the Google Document"),
        initialText: z.string().optional().describe("Initial text content to insert"),
      },
      async ({ title, initialText }) => {
        try {
          const docs = getDocsClient();
          const doc = await docs.documents.create({
            requestBody: { title },
          });

          const documentId = doc.data.documentId;
          if (!documentId) throw new Error("Document created without ID");

          if (initialText) {
            await docs.documents.batchUpdate({
              documentId,
              requestBody: {
                requests: [
                  {
                    insertText: {
                      location: { index: 1 },
                      text: initialText,
                    },
                  },
                ],
              },
            });
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    documentId,
                    title,
                    url: `https://docs.google.com/document/d/${documentId}/edit`,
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
            content: [{ type: "text", text: `Failed to create Google Doc: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // docs_read
    server.tool(
      "docs_read",
      "Read document text content and structure from a Google Document ID",
      {
        documentId: z.string().describe("The ID of the Google Document"),
      },
      async ({ documentId }) => {
        try {
          const docs = getDocsClient();
          const res = await docs.documents.get({ documentId });

          let fullText = "";
          const content = res.data.body?.content || [];
          for (const item of content) {
            if (item.paragraph?.elements) {
              for (const elem of item.paragraph.elements) {
                if (elem.textRun?.content) {
                  fullText += elem.textRun.content;
                }
              }
            }
          }

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    documentId,
                    title: res.data.title,
                    text: fullText,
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
            content: [{ type: "text", text: `Failed to read Google Doc: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // docs_append_text (append text using insertText only)
    server.tool(
      "docs_append_text",
      "Append text to the end of a Google Document using insertText",
      {
        documentId: z.string().describe("The ID of the Google Document"),
        text: z.string().describe("Text to append to the document"),
      },
      async ({ documentId, text }) => {
        try {
          const docs = getDocsClient();
          const doc = await docs.documents.get({ documentId });
          const content = doc.data.body?.content || [];
          const lastElement = content[content.length - 1];
          const endIndex = (lastElement?.endIndex || 2) - 1;

          await docs.documents.batchUpdate({
            documentId,
            requestBody: {
              requests: [
                {
                  insertText: {
                    location: { index: Math.max(1, endIndex) },
                    text: text.startsWith("\n") ? text : `\n${text}`,
                  },
                },
              ],
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    documentId,
                    appendedBytes: text.length,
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
            content: [{ type: "text", text: `Failed to append text to Google Doc: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 4. GOOGLE SHEETS TOOLS
    // ==========================================

    // sheets_create
    server.tool(
      "sheets_create",
      "Create a new Google Spreadsheet with optional sheet tab names",
      {
        title: z.string().describe("Title of the spreadsheet"),
        sheetTitles: z.array(z.string()).optional().describe("Optional initial sheet tab names"),
      },
      async ({ title, sheetTitles }) => {
        try {
          const sheets = getSheetsClient();
          const requestBody: Record<string, any> = {
            properties: { title },
          };
          if (sheetTitles && sheetTitles.length > 0) {
            requestBody.sheets = sheetTitles.map((st) => ({
              properties: { title: st },
            }));
          }

          const res = await sheets.spreadsheets.create({
            requestBody,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    spreadsheetId: res.data.spreadsheetId,
                    title: res.data.properties?.title,
                    spreadsheetUrl: res.data.spreadsheetUrl,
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
            content: [{ type: "text", text: `Failed to create Google Sheet: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // sheets_read
    server.tool(
      "sheets_read",
      "Fetch cell values from a Google Spreadsheet range (e.g. 'Sheet1!A1:D10')",
      {
        spreadsheetId: z.string().describe("The ID of the Google Spreadsheet"),
        range: z.string().describe("The A1 range notation to read (e.g. 'Sheet1!A1:E20')"),
      },
      async ({ spreadsheetId, range }) => {
        try {
          const sheets = getSheetsClient();
          const res = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    spreadsheetId,
                    range: res.data.range,
                    values: res.data.values || [],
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
            content: [{ type: "text", text: `Failed to read Google Sheet range: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // sheets_append
    server.tool(
      "sheets_append",
      "Append rows of data to a Google Spreadsheet range",
      {
        spreadsheetId: z.string().describe("The ID of the Google Spreadsheet"),
        range: z.string().describe("The table or sheet range to append to (e.g. 'Sheet1!A1')"),
        values: z.array(z.array(z.any())).describe("2D array of rows and cell values to append"),
      },
      async ({ spreadsheetId, range, values }) => {
        try {
          const sheets = getSheetsClient();
          const res = await sheets.spreadsheets.values.append({
            spreadsheetId,
            range,
            valueInputOption: "USER_ENTERED",
            requestBody: { values },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    spreadsheetId,
                    updatedRange: res.data.updates?.updatedRange,
                    updatedRows: res.data.updates?.updatedRows,
                    updatedCells: res.data.updates?.updatedCells,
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
            content: [{ type: "text", text: `Failed to append to Google Sheet: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // sheets_update
    server.tool(
      "sheets_update",
      "Update specific cell range values in a Google Spreadsheet",
      {
        spreadsheetId: z.string().describe("The ID of the Google Spreadsheet"),
        range: z.string().describe("The specific cell range to update (e.g. 'Sheet1!B2:D2')"),
        values: z.array(z.array(z.any())).describe("2D array of values to write into the range"),
      },
      async ({ spreadsheetId, range, values }) => {
        try {
          const sheets = getSheetsClient();
          const res = await sheets.spreadsheets.values.update({
            spreadsheetId,
            range,
            valueInputOption: "USER_ENTERED",
            requestBody: { values },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    spreadsheetId,
                    updatedRange: res.data.updatedRange,
                    updatedCells: res.data.updatedCells,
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
            content: [{ type: "text", text: `Failed to update Google Sheet: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 5. GOOGLE CALENDAR TOOLS
    // ==========================================

    // calendar_list_events
    server.tool(
      "calendar_list_events",
      "List upcoming calendar events for a specific calendar",
      {
        calendarId: z.string().default("primary").describe("Calendar ID (default: 'primary')"),
        timeMin: z
          .string()
          .optional()
          .describe("ISO timestamp for earliest event start (default: now)"),
        maxResults: z.number().min(1).max(100).default(15).describe("Max events to return (default: 15)"),
      },
      async ({ calendarId, timeMin, maxResults }) => {
        try {
          const calendar = getCalendarClient();
          const res = await calendar.events.list({
            calendarId,
            timeMin: timeMin || new Date().toISOString(),
            maxResults,
            singleEvents: true,
            orderBy: "startTime",
          });

          const events = (res.data.items || []).map((ev) => ({
            id: ev.id,
            summary: ev.summary,
            description: ev.description,
            start: ev.start?.dateTime || ev.start?.date,
            end: ev.end?.dateTime || ev.end?.date,
            location: ev.location,
            htmlLink: ev.htmlLink,
            attendees: (ev.attendees || []).map((a) => a.email),
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    calendarId,
                    count: events.length,
                    events,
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
            content: [{ type: "text", text: `Failed to list calendar events: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // calendar_create_event (sendInvites guardrail: default false)
    server.tool(
      "calendar_create_event",
      "Create a new event on Google Calendar. Invitations are NOT sent unless sendInvites: true.",
      {
        calendarId: z.string().default("primary").describe("Calendar ID (default: 'primary')"),
        summary: z.string().describe("Title or summary of the event"),
        description: z.string().optional().describe("Description of the event"),
        start: z.string().describe("Event start time (ISO 8601 string, e.g. '2026-11-12T09:00:00Z')"),
        end: z.string().describe("Event end time (ISO 8601 string, e.g. '2026-11-12T10:00:00Z')"),
        location: z.string().optional().describe("Event location"),
        attendees: z.array(z.string()).optional().describe("List of attendee email addresses"),
        sendInvites: z
          .boolean()
          .default(false)
          .describe("Whether to email calendar invitations to attendees (default: false)"),
      },
      async ({ calendarId, summary, description, start, end, location, attendees, sendInvites }) => {
        try {
          const calendar = getCalendarClient();
          const requestBody: Record<string, any> = {
            summary,
            description,
            start: { dateTime: start },
            end: { dateTime: end },
            location,
          };

          if (attendees && attendees.length > 0) {
            requestBody.attendees = attendees.map((email) => ({ email }));
          }

          const res = await calendar.events.insert({
            calendarId,
            sendUpdates: sendInvites ? "all" : "none",
            requestBody,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    eventId: res.data.id,
                    summary: res.data.summary,
                    htmlLink: res.data.htmlLink,
                    sendInvitesUsed: sendInvites,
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
            content: [{ type: "text", text: `Failed to create calendar event: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // calendar_update_event
    server.tool(
      "calendar_update_event",
      "Modify details of an existing Google Calendar event",
      {
        calendarId: z.string().default("primary").describe("Calendar ID (default: 'primary')"),
        eventId: z.string().describe("The ID of the event to modify"),
        summary: z.string().optional().describe("New title for the event"),
        description: z.string().optional().describe("New description"),
        start: z.string().optional().describe("New start ISO timestamp"),
        end: z.string().optional().describe("New end ISO timestamp"),
        location: z.string().optional().describe("New location"),
      },
      async ({ calendarId, eventId, summary, description, start, end, location }) => {
        try {
          const calendar = getCalendarClient();
          const requestBody: Record<string, any> = {};
          if (summary !== undefined) requestBody.summary = summary;
          if (description !== undefined) requestBody.description = description;
          if (location !== undefined) requestBody.location = location;
          if (start) requestBody.start = { dateTime: start };
          if (end) requestBody.end = { dateTime: end };

          const res = await calendar.events.patch({
            calendarId,
            eventId,
            requestBody,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    eventId: res.data.id,
                    summary: res.data.summary,
                    htmlLink: res.data.htmlLink,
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
            content: [{ type: "text", text: `Failed to update calendar event: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 6. GOOGLE TASKS TOOLS
    // ==========================================

    // tasks_list
    server.tool(
      "tasks_list",
      "Fetch tasks from a Google Tasks list",
      {
        tasklistId: z.string().default("@default").describe("Task list ID (default: '@default')"),
        showCompleted: z.boolean().default(false).describe("Include completed tasks"),
        maxResults: z.number().min(1).max(100).default(20).describe("Max results (default: 20)"),
      },
      async ({ tasklistId, showCompleted, maxResults }) => {
        try {
          const tasks = getTasksClient();
          const res = await tasks.tasks.list({
            tasklist: tasklistId,
            showCompleted,
            maxResults,
          });

          const items = (res.data.items || []).map((t) => ({
            id: t.id,
            title: t.title,
            notes: t.notes,
            status: t.status,
            due: t.due,
            completed: t.completed,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    tasklistId,
                    count: items.length,
                    tasks: items,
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
            content: [{ type: "text", text: `Failed to list tasks: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // tasks_create
    server.tool(
      "tasks_create",
      "Add a new task item to Google Tasks",
      {
        title: z.string().describe("Title of the task"),
        notes: z.string().optional().describe("Optional task details or notes"),
        due: z.string().optional().describe("RFC 3339 due date timestamp (e.g. '2026-11-20T00:00:00.000Z')"),
        tasklistId: z.string().default("@default").describe("Task list ID (default: '@default')"),
      },
      async ({ title, notes, due, tasklistId }) => {
        try {
          const tasks = getTasksClient();
          const res = await tasks.tasks.insert({
            tasklist: tasklistId,
            requestBody: {
              title,
              notes,
              due,
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    taskId: res.data.id,
                    title: res.data.title,
                    status: res.data.status,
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
            content: [{ type: "text", text: `Failed to create task: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // tasks_complete
    server.tool(
      "tasks_complete",
      "Mark a Google Task as completed",
      {
        taskId: z.string().describe("The ID of the task to complete"),
        tasklistId: z.string().default("@default").describe("Task list ID (default: '@default')"),
      },
      async ({ taskId, tasklistId }) => {
        try {
          const tasks = getTasksClient();
          const res = await tasks.tasks.patch({
            tasklist: tasklistId,
            task: taskId,
            requestBody: {
              status: "completed",
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    taskId: res.data.id,
                    title: res.data.title,
                    status: res.data.status,
                    completedAt: res.data.completed,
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
            content: [{ type: "text", text: `Failed to complete task: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 7. GOOGLE CONTACTS (PEOPLE API) TOOLS
    // ==========================================

    // contacts_search
    server.tool(
      "contacts_search",
      "Search Google Contacts by name or email address",
      {
        query: z.string().describe("Contact name or email search term"),
        pageSize: z.number().min(1).max(30).default(10).describe("Max results (default: 10)"),
      },
      async ({ query, pageSize }) => {
        try {
          const people = getPeopleClient();
          const res = await people.people.searchContacts({
            query,
            pageSize,
            readMask: "names,emailAddresses,phoneNumbers,organizations",
          });

          const results = (res.data.results || []).map((r) => {
            const p = r.person;
            return {
              resourceName: p?.resourceName,
              etag: p?.etag,
              name: p?.names?.[0]?.displayName,
              emails: p?.emailAddresses?.map((e) => e.value),
              phones: p?.phoneNumbers?.map((ph) => ph.value),
              organization: p?.organizations?.[0]?.name,
            };
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    query,
                    count: results.length,
                    contacts: results,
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
            content: [{ type: "text", text: `Failed to search contacts: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // contacts_list
    server.tool(
      "contacts_list",
      "List contacts from the user's primary Google Contacts address book",
      {
        pageSize: z.number().min(1).max(100).default(20).describe("Max contacts to return (default: 20)"),
      },
      async ({ pageSize }) => {
        try {
          const people = getPeopleClient();
          const res = await people.people.connections.list({
            resourceName: "people/me",
            pageSize,
            personFields: "names,emailAddresses,phoneNumbers,organizations",
          });

          const connections = (res.data.connections || []).map((p) => ({
            resourceName: p.resourceName,
            etag: p.etag,
            displayName: p.names?.[0]?.displayName,
            givenName: p.names?.[0]?.givenName,
            familyName: p.names?.[0]?.familyName,
            emails: p.emailAddresses?.map((e) => e.value),
            phones: p.phoneNumbers?.map((ph) => ph.value),
            company: p.organizations?.[0]?.name,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    totalItems: res.data.totalItems,
                    count: connections.length,
                    contacts: connections,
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
            content: [{ type: "text", text: `Failed to list contacts: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // contacts_create
    server.tool(
      "contacts_create",
      "Add a new contact card to Google Contacts",
      {
        givenName: z.string().describe("Contact first name"),
        familyName: z.string().optional().describe("Contact last name"),
        email: z.string().optional().describe("Primary email address"),
        phone: z.string().optional().describe("Primary phone number"),
        organization: z.string().optional().describe("Company or organization name"),
      },
      async ({ givenName, familyName, email, phone, organization }) => {
        try {
          const people = getPeopleClient();
          const contactPayload: Record<string, any> = {
            names: [{ givenName, familyName: familyName || "" }],
          };
          if (email) {
            contactPayload.emailAddresses = [{ value: email, type: "work" }];
          }
          if (phone) {
            contactPayload.phoneNumbers = [{ value: phone, type: "work" }];
          }
          if (organization) {
            contactPayload.organizations = [{ name: organization }];
          }

          const res = await people.people.createContact({
            requestBody: contactPayload,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    resourceName: res.data.resourceName,
                    etag: res.data.etag,
                    displayName: res.data.names?.[0]?.displayName,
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
            content: [{ type: "text", text: `Failed to create contact: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // contacts_update
    server.tool(
      "contacts_update",
      "Update contact information on an existing Google Contact",
      {
        resourceName: z.string().describe("Contact resource name (e.g. 'people/c1234567890')"),
        etag: z.string().describe("Current ETag of the contact to ensure optimistic concurrency"),
        givenName: z.string().optional().describe("New first name"),
        familyName: z.string().optional().describe("New last name"),
        email: z.string().optional().describe("New email address"),
        phone: z.string().optional().describe("New phone number"),
      },
      async ({ resourceName, etag, givenName, familyName, email, phone }) => {
        try {
          const people = getPeopleClient();
          const updateFields: string[] = [];
          const contactPayload: Record<string, any> = { etag };

          if (givenName || familyName) {
            contactPayload.names = [{ givenName: givenName || "", familyName: familyName || "" }];
            updateFields.push("names");
          }
          if (email) {
            contactPayload.emailAddresses = [{ value: email }];
            updateFields.push("emailAddresses");
          }
          if (phone) {
            contactPayload.phoneNumbers = [{ value: phone }];
            updateFields.push("phoneNumbers");
          }

          const res = await people.people.updateContact({
            resourceName,
            updatePersonFields: updateFields.join(","),
            requestBody: contactPayload,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    resourceName: res.data.resourceName,
                    etag: res.data.etag,
                    displayName: res.data.names?.[0]?.displayName,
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
            content: [{ type: "text", text: `Failed to update contact: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
