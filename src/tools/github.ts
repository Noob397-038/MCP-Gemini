import { Octokit } from "octokit";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "./index.js";

function getOctokit(): Octokit {
  const token = process.env.GITHUB_PAT?.trim();
  if (!token) {
    throw new Error("Missing GITHUB_PAT environment variable. Please set GITHUB_PAT.");
  }
  return new Octokit({ auth: token });
}

export const githubModule: ToolModule = {
  id: "github",
  name: "GitHub REST API",
  description: "Manage repositories, issues, pull requests, workflows, and commits via Octokit",
  requiredEnv: ["GITHUB_PAT"],
  isAvailable: () => Boolean(process.env.GITHUB_PAT && process.env.GITHUB_PAT.trim() !== ""),
  register: (server: McpServer) => {
    // ==========================================
    // 1. github_list_repos
    // ==========================================
    server.tool(
      "github_list_repos",
      "List repositories for the authenticated user",
      {
        visibility: z
          .enum(["all", "public", "private"])
          .default("all")
          .describe("Filter by visibility"),
        sort: z
          .enum(["created", "updated", "pushed", "full_name"])
          .default("updated")
          .describe("Sort order"),
        per_page: z.number().min(1).max(100).default(30).describe("Results per page"),
        page: z.number().min(1).default(1).describe("Page number"),
      },
      async ({ visibility, sort, per_page, page }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.repos.listForAuthenticatedUser({
            visibility,
            sort,
            per_page,
            page,
          });

          const repos = data.map((r) => ({
            id: r.id,
            name: r.name,
            fullName: r.full_name,
            private: r.private,
            htmlUrl: r.html_url,
            description: r.description,
            stargazersCount: r.stargazers_count,
            forksCount: r.forks_count,
            defaultBranch: r.default_branch,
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
            content: [{ type: "text", text: `Failed to list repositories: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 2. github_get_repo
    // ==========================================
    server.tool(
      "github_get_repo",
      "Get metadata and details for a specific repository",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
      },
      async ({ owner, repo }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.repos.get({ owner, repo });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    name: data.name,
                    fullName: data.full_name,
                    private: data.private,
                    htmlUrl: data.html_url,
                    description: data.description,
                    defaultBranch: data.default_branch,
                    openIssuesCount: data.open_issues_count,
                    stargazersCount: data.stargazers_count,
                    topics: data.topics,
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
            content: [{ type: "text", text: `Failed to get repository: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 3. github_create_issue
    // ==========================================
    server.tool(
      "github_create_issue",
      "Create a new issue in a GitHub repository",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        title: z.string().describe("Title of the issue"),
        body: z.string().optional().describe("Markdown content for the issue body"),
        labels: z.array(z.string()).optional().describe("Labels to apply"),
        assignees: z.array(z.string()).optional().describe("Usernames to assign"),
      },
      async ({ owner, repo, title, body, labels, assignees }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.issues.create({
            owner,
            repo,
            title,
            body: body || "",
            labels,
            assignees,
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
            content: [{ type: "text", text: `Failed to create issue: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 4. github_list_issues
    // ==========================================
    server.tool(
      "github_list_issues",
      "List issues in a GitHub repository",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        state: z.enum(["open", "closed", "all"]).default("open").describe("Issue state"),
        per_page: z.number().min(1).max(100).default(20).describe("Results per page"),
        page: z.number().min(1).default(1).describe("Page number"),
      },
      async ({ owner, repo, state, per_page, page }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.issues.listForRepo({
            owner,
            repo,
            state,
            per_page,
            page,
          });

          const issues = data.map((i) => ({
            number: i.number,
            title: i.title,
            state: i.state,
            htmlUrl: i.html_url,
            isPullRequest: Boolean(i.pull_request),
            user: i.user?.login,
            createdAt: i.created_at,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: issues.length,
                    page,
                    issues,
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
            content: [{ type: "text", text: `Failed to list issues: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 5. github_create_pull_request
    // ==========================================
    server.tool(
      "github_create_pull_request",
      "Create a pull request in a GitHub repository",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        title: z.string().describe("Pull request title"),
        head: z.string().describe("Branch where changes are implemented (e.g. 'feature-branch')"),
        base: z.string().describe("Branch into which changes should be merged (e.g. 'main')"),
        body: z.string().optional().describe("Pull request description"),
        draft: z.boolean().default(false).describe("Create as draft PR"),
      },
      async ({ owner, repo, title, head, base, body, draft }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.pulls.create({
            owner,
            repo,
            title,
            head,
            base,
            body: body || "",
            draft,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    pullRequestNumber: data.number,
                    htmlUrl: data.html_url,
                    title: data.title,
                    state: data.state,
                    draft: data.draft,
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
            content: [{ type: "text", text: `Failed to create pull request: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 6. github_list_pull_requests
    // ==========================================
    server.tool(
      "github_list_pull_requests",
      "List pull requests in a GitHub repository",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        state: z.enum(["open", "closed", "all"]).default("open").describe("PR state"),
        per_page: z.number().min(1).max(100).default(20).describe("Results per page"),
        page: z.number().min(1).default(1).describe("Page number"),
      },
      async ({ owner, repo, state, per_page, page }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.pulls.list({
            owner,
            repo,
            state,
            per_page,
            page,
          });

          const prs = data.map((pr) => ({
            number: pr.number,
            title: pr.title,
            state: pr.state,
            htmlUrl: pr.html_url,
            draft: pr.draft,
            user: pr.user?.login,
            head: pr.head.ref,
            base: pr.base.ref,
            createdAt: pr.created_at,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: prs.length,
                    page,
                    pullRequests: prs,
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
            content: [{ type: "text", text: `Failed to list pull requests: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 7. github_push_file
    // ==========================================
    server.tool(
      "github_push_file",
      "Create or update a file in a GitHub repository with a commit",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        path: z.string().describe("Path to the file within the repository (e.g. 'src/index.ts')"),
        message: z.string().describe("Commit message"),
        content: z.string().describe("File content (text or base64)"),
        branch: z.string().default("main").describe("Target branch (default: 'main')"),
        sha: z.string().optional().describe("Existing blob SHA if updating existing file"),
      },
      async ({ owner, repo, path, message, content, branch, sha }) => {
        try {
          const octokit = getOctokit();
          const cleanPath = path.startsWith("/") ? path.slice(1) : path;
          let targetSha = sha;

          if (!targetSha) {
            try {
              const existing = await octokit.rest.repos.getContent({
                owner,
                repo,
                path: cleanPath,
                ref: branch,
              });
              if ("sha" in existing.data) {
                targetSha = existing.data.sha;
              }
            } catch {
              // File does not exist yet
            }
          }

          const base64Content = Buffer.from(content, "utf-8").toString("base64");

          const { data } = await octokit.rest.repos.createOrUpdateFileContents({
            owner,
            repo,
            path: cleanPath,
            message,
            content: base64Content,
            branch,
            sha: targetSha,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    path: cleanPath,
                    commitSha: data.commit.sha,
                    commitUrl: data.commit.html_url,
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
            content: [{ type: "text", text: `Failed to push file to GitHub: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 8. github_list_workflows
    // ==========================================
    server.tool(
      "github_list_workflows",
      "List GitHub Actions workflows in a repository",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
      },
      async ({ owner, repo }) => {
        try {
          const octokit = getOctokit();
          const { data } = await octokit.rest.actions.listRepoWorkflows({
            owner,
            repo,
          });

          const workflows = (data.workflows || []).map((w) => ({
            id: w.id,
            name: w.name,
            path: w.path,
            state: w.state,
            htmlUrl: w.html_url,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: workflows.length,
                    workflows,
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
            content: [{ type: "text", text: `Failed to list workflows: ${error.message || String(error)}` }],
          };
        }
      }
    );

    // ==========================================
    // 9. github_trigger_workflow
    // ==========================================
    server.tool(
      "github_trigger_workflow",
      "Trigger a GitHub Actions workflow dispatch event",
      {
        owner: z.string().describe("Repository owner"),
        repo: z.string().describe("Repository name"),
        workflow_id: z.union([z.string(), z.number()]).describe("Workflow file name (e.g. 'deploy.yml') or numeric ID"),
        ref: z.string().default("main").describe("Git reference / branch to run workflow on (default: 'main')"),
        inputs: z.record(z.any()).optional().describe("Workflow input parameters"),
      },
      async ({ owner, repo, workflow_id, ref, inputs }) => {
        try {
          const octokit = getOctokit();
          await octokit.rest.actions.createWorkflowDispatch({
            owner,
            repo,
            workflow_id,
            ref,
            inputs,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    message: `Workflow ${workflow_id} dispatched successfully on branch '${ref}'`,
                    owner,
                    repo,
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
            content: [{ type: "text", text: `Failed to dispatch workflow: ${error.message || String(error)}` }],
          };
        }
      }
    );
  },
};
