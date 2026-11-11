import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getCanvaHeaders() {
  const apiKey = process.env.CANVA_API_KEY;
  if (!apiKey) {
    throw new Error("Missing CANVA_API_KEY environment variable");
  }

  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
}

export const canvaModule: ToolModule = {
  id: "canva",
  name: "Canva Connect API",
  description: "Create designs from templates and export assets using Canva Connect API",
  requiredEnv: ["CANVA_API_KEY"],
  register: (server: McpServer) => {
    // Tool: canva_create_design_from_template
    server.tool(
      "canva_create_design_from_template",
      "Create a new Canva design based on a template or brand template ID",
      {
        template_id: z.string().describe("Canva template ID or brand template ID"),
        title: z.string().optional().describe("Optional title for the created design"),
        data: z
          .record(z.any())
          .optional()
          .describe("Autofill data dictionary for template variables if applicable"),
      },
      async ({ template_id, title, data: autofillData }) => {
        try {
          const headers = getCanvaHeaders();

          // If autofill data is present, call the autofills endpoint
          if (autofillData && Object.keys(autofillData).length > 0) {
            const url = "https://api.canva.com/rest/v1/autofills";
            const res = await apiRequest(url, {
              method: "POST",
              headers,
              body: {
                brand_template_id: template_id,
                title: title || "New Design",
                data: autofillData,
              },
            });

            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(
                    {
                      success: true,
                      type: "autofill_job",
                      job: res.job,
                      message: "Canva template autofill job initiated",
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          }

          // Standard design creation from template
          const url = "https://api.canva.com/rest/v1/designs";
          const res = await apiRequest(url, {
            method: "POST",
            headers,
            body: {
              design_type: {
                type: "preset",
                name: "doc",
              },
              asset_id: template_id,
              title: title || "New Design",
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    designId: res.design?.id,
                    title: res.design?.title,
                    urls: res.design?.urls,
                    design: res.design,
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
                text: `Failed to create Canva design: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: canva_export_asset
    server.tool(
      "canva_export_asset",
      "Export a Canva design to PNG, JPG, PDF, or MP4",
      {
        design_id: z.string().describe("The ID of the Canva design to export"),
        format: z
          .enum(["png", "jpg", "pdf", "mp4", "gif"])
          .default("png")
          .describe("Export file format (default: 'png')"),
        quality: z
          .number()
          .min(1)
          .max(100)
          .optional()
          .describe("Export quality for JPG/PDF (1-100)"),
      },
      async ({ design_id, format, quality }) => {
        try {
          const headers = getCanvaHeaders();
          const url = "https://api.canva.com/rest/v1/exports";

          const exportFormat: Record<string, any> = {
            type: format,
          };
          if (quality !== undefined) {
            exportFormat.quality = quality;
          }

          const res = await apiRequest(url, {
            method: "POST",
            headers,
            body: {
              design_id,
              format: exportFormat,
            },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    jobId: res.job?.id,
                    status: res.job?.status,
                    urls: res.job?.urls,
                    exportJob: res.job,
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
                text: `Failed to export Canva asset: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
