import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getGithubHeaders() {
  const pat = process.env.GITHUB_PAT;
  if (!pat) {
    throw new Error("Missing GITHUB_PAT environment variable");
  }

  return {
    Authorization: `Bearer ${pat}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "Modular-MCP-Server",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

export const githubModule: ToolModule = {
  id: "github",
  name: "GitHub API",
  description: "Create issues, push files, and list repositories via GitHub REST API",
  requiredEnv: ["GITHUB_PAT"],
  register: (server: McpServer) => {
    // Tool: github_create_issue
    server.tool(
      "github_create_issue",
      "Create a new issue in a GitHub repository",
      {
        owner: z.string().describe("Repository owner (user or organization)"),
        repo: z.string().describe("Repository name"),
        title: z.string().describe("Issue title"),
        body: z.string().optional().describe("Issue description / markdown body"),
        labels: z.array(z.string()).optional().describe("Labels to associate with the issue"),
        assignees: z.array(z.string()).optional().describe("Usernames to assign to the issue"),
      },
      async ({ owner, repo, title, body = "", labels, assignees }) => {
        try {
          const headers = getGithubHeaders();
          const url = `https://api.github.com/repos/${owner}/${repo}/issues`;

          const payload: Record<string, any> = {
            title,
            body,
          };
          if (labels && labels.length > 0) payload.labels = labels;
          if (assignees && assignees.length > 0) payload.assignees = assignees;

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: payload,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    issueNumber: data.number,
                    htmlUrl: data.html_url,
                    title: data.title,
                    state: data.state,
                    createdAt: data.created_at,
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
                text: `Failed to create GitHub issue: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: github_push_file
    server.tool(
      "github_push_file",
      "Create or update a file in a GitHub repository with commit message",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        path: z.string().describe("Path to the file within the repository (e.g. 'src/index.ts')"),
        message: z.string().describe("Commit message"),
        content: z.string().describe("File content (plain text or base64 string)"),
        branch: z.string().default("main").describe("Target branch (default: 'main')"),
        isBase64: z.boolean().default(false).describe("Whether content is already base64 encoded"),
        sha: z.string().optional().describe("Blob SHA of file being replaced (if known; if omitted, automatically detected)"),
      },
      async ({ owner, repo, path, message, content, branch, isBase64, sha }) => {
        try {
          const headers = getGithubHeaders();
          const cleanPath = path.startsWith("/") ? path.slice(1) : path;
          const url = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}`;

          let targetSha = sha;

          // If sha is not provided, check if file exists to fetch sha for update
          if (!targetSha) {
            try {
              const existing = await apiRequest(`${url}?ref=${encodeURIComponent(branch)}`, {
                method: "GET",
                headers,
              });
              if (existing && existing.sha) {
                targetSha = existing.sha;
              }
            } catch {
              // File does not exist, creating new file
            }
          }

          const base64Content = isBase64
            ? content
            : Buffer.from(content, "utf-8").toString("base64");

          const payload: Record<string, any> = {
            message,
            content: base64Content,
            branch,
          };
          if (targetSha) {
            payload.sha = targetSha;
          }

          const data = await apiRequest(url, {
            method: "PUT",
            headers,
            body: payload,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    path: data.content?.path || cleanPath,
                    commitSha: data.commit?.sha,
                    commitUrl: data.commit?.html_url,
                    htmlUrl: data.content?.html_url,
                    branch,
                    action: targetSha ? "updated" : "created",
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
                text: `Failed to push file to GitHub: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: github_list_repos
    server.tool(
      "github_list_repos",
      "List repositories for the authenticated user",
      {
        visibility: z
          .enum(["all", "public", "private"])
          .default("all")
          .describe("Repository visibility filter"),
        sort: z
          .enum(["created", "updated", "pushed", "full_name"])
          .default("updated")
          .describe("Sort order"),
        per_page: z
          .number()
          .min(1)
          .max(100)
          .default(30)
          .describe("Number of results per page (max 100)"),
        page: z.number().min(1).default(1).describe("Page number of results"),
      },
      async ({ visibility, sort, per_page, page }) => {
        try {
          const headers = getGithubHeaders();
          const params = new URLSearchParams({
            visibility,
            sort,
            per_page: String(per_page),
            page: String(page),
          });

          const data = await apiRequest(
            `https://api.github.com/user/repos?${params.toString()}`,
            {
              method: "GET",
              headers,
            }
          );

          const repos = (data as any[]).map((r) => ({
            id: r.id,
            name: r.name,
            fullName: r.full_name,
            private: r.private,
            htmlUrl: r.html_url,
            description: r.description,
            fork: r.fork,
            stargazersCount: r.stargazers_count,
            language: r.language,
            updatedAt: r.updated_at,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: repos.length,
                    page,
                    per_page,
                    repositories: repos,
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
                text: `Failed to list GitHub repositories: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
