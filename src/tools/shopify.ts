import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolModule } from "../types.js";
import { apiRequest } from "../utils/http.js";

function getShopifyConfig() {
  const token = process.env.SHOPIFY_ADMIN_API_TOKEN;
  let shopName = process.env.SHOPIFY_SHOP_NAME;

  if (!token || !shopName) {
    throw new Error("Missing SHOPIFY_ADMIN_API_TOKEN or SHOPIFY_SHOP_NAME environment variable");
  }

  shopName = shopName.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!shopName.includes(".myshopify.com")) {
    shopName = `${shopName}.myshopify.com`;
  }

  return {
    shopDomain: shopName,
    baseUrl: `https://${shopName}/admin/api/2024-01`,
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
  };
}

export const shopifyModule: ToolModule = {
  id: "shopify",
  name: "Shopify Admin API",
  description: "Manage orders, update inventory levels, and create products in Shopify",
  requiredEnv: ["SHOPIFY_ADMIN_API_TOKEN", "SHOPIFY_SHOP_NAME"],
  register: (server: McpServer) => {
    // Tool: shopify_get_orders
    server.tool(
      "shopify_get_orders",
      "Retrieve recent store orders from Shopify Admin API",
      {
        status: z
          .enum(["open", "closed", "cancelled", "any"])
          .default("any")
          .describe("Filter orders by status (default: any)"),
        limit: z
          .number()
          .min(1)
          .max(250)
          .default(10)
          .describe("Number of orders to retrieve (max 250, default 10)"),
        financial_status: z
          .string()
          .optional()
          .describe("Filter by financial status (e.g. 'paid', 'pending', 'authorized')"),
        fulfillment_status: z
          .string()
          .optional()
          .describe("Filter by fulfillment status (e.g. 'shipped', 'unshipped')"),
      },
      async ({ status, limit, financial_status, fulfillment_status }) => {
        try {
          const { baseUrl, headers } = getShopifyConfig();
          const params = new URLSearchParams({
            status,
            limit: String(limit),
          });
          if (financial_status) params.set("financial_status", financial_status);
          if (fulfillment_status) params.set("fulfillment_status", fulfillment_status);

          const url = `${baseUrl}/orders.json?${params.toString()}`;
          const data = await apiRequest(url, { method: "GET", headers });

          const orders = (data.orders || []).map((o: any) => ({
            id: o.id,
            orderNumber: o.order_number,
            name: o.name,
            createdAt: o.created_at,
            totalPrice: o.total_price,
            currency: o.currency,
            financialStatus: o.financial_status,
            fulfillmentStatus: o.fulfillment_status,
            email: o.email,
            customer: o.customer
              ? {
                  id: o.customer.id,
                  firstName: o.customer.first_name,
                  lastName: o.customer.last_name,
                  email: o.customer.email,
                }
              : null,
            lineItemsCount: o.line_items?.length || 0,
            lineItems: (o.line_items || []).map((item: any) => ({
              id: item.id,
              title: item.title,
              quantity: item.quantity,
              price: item.price,
              sku: item.sku,
            })),
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    count: orders.length,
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
                text: `Failed to fetch Shopify orders: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: shopify_update_inventory
    server.tool(
      "shopify_update_inventory",
      "Set the available stock quantity for an inventory item at a specific location",
      {
        inventory_item_id: z
          .union([z.number(), z.string()])
          .describe("The unique ID of the Shopify inventory item"),
        location_id: z
          .union([z.number(), z.string()])
          .describe("The location ID where the inventory is stored"),
        available: z
          .number()
          .describe("The absolute available quantity to set"),
      },
      async ({ inventory_item_id, location_id, available }) => {
        try {
          const { baseUrl, headers } = getShopifyConfig();
          const url = `${baseUrl}/inventory_levels/set.json`;

          const body = {
            inventory_item_id: Number(inventory_item_id),
            location_id: Number(location_id),
            available,
          };

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    message: "Inventory level successfully updated",
                    inventoryLevel: data.inventory_level,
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
                text: `Failed to update Shopify inventory: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );

    // Tool: shopify_create_product
    server.tool(
      "shopify_create_product",
      "Create a new product with variant pricing and details in Shopify",
      {
        title: z.string().describe("Title of the product"),
        body_html: z.string().optional().describe("HTML description of the product"),
        vendor: z.string().optional().describe("Product vendor name"),
        product_type: z.string().optional().describe("Product category or type"),
        price: z.string().optional().describe("Variant price (e.g. '29.99')"),
        sku: z.string().optional().describe("Stock Keeping Unit (SKU) code"),
        tags: z.string().optional().describe("Comma-separated tags (e.g. 'sale, electronics')"),
        status: z
          .enum(["active", "draft", "archived"])
          .default("active")
          .describe("Product publication status (default: 'active')"),
      },
      async ({ title, body_html = "", vendor, product_type, price, sku, tags, status }) => {
        try {
          const { baseUrl, shopDomain, headers } = getShopifyConfig();
          const url = `${baseUrl}/products.json`;

          const productPayload: Record<string, any> = {
            title,
            body_html,
            status,
          };

          if (vendor) productPayload.vendor = vendor;
          if (product_type) productPayload.product_type = product_type;
          if (tags) productPayload.tags = tags;

          if (price !== undefined || sku !== undefined) {
            productPayload.variants = [
              {
                ...(price !== undefined ? { price } : {}),
                ...(sku !== undefined ? { sku } : {}),
              },
            ];
          }

          const data = await apiRequest(url, {
            method: "POST",
            headers,
            body: { product: productPayload },
          });

          const created = data.product;

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    productId: created.id,
                    title: created.title,
                    handle: created.handle,
                    status: created.status,
                    adminUrl: `https://${shopDomain}/admin/products/${created.id}`,
                    variants: (created.variants || []).map((v: any) => ({
                      id: v.id,
                      inventoryItemId: v.inventory_item_id,
                      price: v.price,
                      sku: v.sku,
                    })),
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
                text: `Failed to create Shopify product: ${error.message || String(error)}`,
              },
            ],
          };
        }
      }
    );
  },
};
