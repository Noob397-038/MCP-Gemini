/**
 * HTTP helper utility for API requests using standard Node.js fetch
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
