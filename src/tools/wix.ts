import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getWixHeaders() {
  const apiKey = process.env.WIX_API_KEY;
  const siteId = process.env.WIX_SITE_ID;

  if (!apiKey || !siteId) {
    throw new Error("Missing WIX_API_KEY or WIX_SITE_ID environment variable");
  }

  return {
    Authorization: apiKey,
    "wix-site-id": siteId,
    "Content-Type": "application/json",
  };
}

export const wixModule: ToolModule = {
  id: "wix",
  name: "Wix REST APIs",
  description: "Create contacts, update store inventory, and query eCommerce orders in Wix",
  requiredEnv: ["WIX_API_KEY", "WIX_SITE_ID"],
  register: (server: McpServer) => {
    // Tool: wix_create_contact
    server.tool(
      "wix_create_contact",
      "Create a new contact in Wix Contacts v4 API",
      {
        firstName: z.string().optional().describe("First name of the contact"),
        lastName: z.string().optional().describe("Last name of the contact"),
        email: z.string().optional().describe("Primary email address"),
        phone: z.string().optional().describe("Primary phone number"),
        company: z.string().optional().describe("Company or organization name"),
        labels: z.array(z.string()).optional().describe("Labels/tags to apply to the contact"),
      },
      async ({ firstName, lastName, email, phone, company, labels }) => {
        try {
          const headers = getWixHeaders();
          const url = "https://www.wixapis.com/contacts/v4/contacts";

          const info: Record<string, any> = {};

          if (firstName || lastName) {
            info.name = {
              first: firstName || "",
              last: lastName || "",
            };
          }

          if (email) {
            info.emails = {
              items: [{ tag: "MAIN", email, primary: true }],
            };
          }

          if (phone) {
            info.phones = {
              items: [{ tag: "MOBILE", phone, primary: true }],
            };
          }

          if (company) {
            info.company = company;
          }

          if (labels && labels.length > 0) {
            info.labelKeys = {
              items: labels,
            };
          }

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: { info },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    contactId: data.contact?.id,
                    contact: data.contact,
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
                text: `Failed to create Wix contact: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: wix_update_inventory
    server.tool(
      "wix_update_inventory",
      "Update inventory stock status or quantity for a Wix Store inventory item",
      {
        inventoryItemId: z.string().describe("The ID of the Wix inventory item"),
        inStock: z.boolean().optional().describe("Set whether item is in stock (boolean)"),
        quantity: z.number().optional().describe("Set numeric available inventory quantity"),
      },
      async ({ inventoryItemId, inStock, quantity }) => {
        try {
          const headers = getWixHeaders();
          const url = `https://www.wixapis.com/stores/v2/inventoryItems/${inventoryItemId}`;

          const inventoryItem: Record<string, any> = {};
          if (inStock !== undefined) {
            inventoryItem.inStock = inStock;
          }
          if (quantity !== undefined) {
            inventoryItem.trackQuantity = true;
            inventoryItem.variants = [
              {
                inStock: inStock !== undefined ? inStock : quantity > 0,
                quantity: quantity,
              },
            ];
          }

          const data = await apiRequest(url, {
            method: "PATCH",
            headers,
            body: { inventoryItem },
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    inventoryItemId,
                    inventory: data.inventoryItem,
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
                text: `Failed to update Wix inventory: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: wix_get_orders
    server.tool(
      "wix_get_orders",
      "Query eCommerce orders from Wix Store",
      {
        limit: z.number().min(1).max(100).default(20).describe("Number of orders to retrieve (max 100)"),
        offset: z.number().min(0).default(0).describe("Pagination offset"),
      },
      async ({ limit, offset }) => {
        try {
          const headers = getWixHeaders();
          // Use ecom v1 orders search
          const url = "https://www.wixapis.com/ecom/v1/orders/search";

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: {
              search: {
                paging: {
                  limit,
                  offset,
                },
              },
            },
          });

          const orders = (data.orders || []).map((o: any) => ({
            id: o.id,
            number: o.number,
            createdDate: o.createdDate,
            paymentStatus: o.paymentStatus,
            fulfillmentStatus: o.fulfillmentStatus,
            priceSummary: o.priceSummary,
            buyerInfo: o.buyerInfo,
            lineItems: (o.lineItems || []).map((item: any) => ({
              id: item.id,
              productName: item.productName?.original || item.name,
              quantity: item.quantity,
              price: item.price?.amount,
            })),
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    total: data.total || orders.length,
                    limit,
                    offset,
                    orders,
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
                text: `Failed to query Wix orders: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
