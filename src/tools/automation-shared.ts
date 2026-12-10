import { errorMessage } from "./shared.js";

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
