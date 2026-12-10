import { z } from "zod";

import { errorMessage } from "./shared.js";

export const configSchema = z.record(z.string(), z.unknown());

export function automationUrl(appUrl: string, automationId: string | undefined) {
  return automationId ? `${appUrl}/automations-hub#automation-builder=${automationId}` : undefined;
}

// A type alias, not an interface: the SDK's result type has an index signature.
export type ToolResult = {
  isError?: boolean;
  content: { type: "text"; text: string }[];
};

export function jsonResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function errorResult(error: unknown): ToolResult {
  return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
}
