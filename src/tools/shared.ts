import { z } from "zod";

import { HttpError } from "../contractbook/base-client.js";
import type { TemplateDataField } from "../contractbook/client.js";

export const dataFieldTypes = ["text", "number", "date", "select", "checkbox"] as const;

export const signatureVerificationMethods = [
  "sms",
  "basic",
  "wet_signature",
  "criipto_dk_mitid_substantial",
  "criipto_dk_mitid_business",
  "criipto_no_bankid",
  "criipto_se_bankid_same_device",
  "criipto_se_bankid_another_device",
  "criipto_fi_bankid",
  "criipto_fi_bankid_mobile",
] as const;

export const dataFieldSchema = z.object({
  name: z.string().describe("Data field name"),
  type: z.enum(dataFieldTypes).describe("Data field type"),
  value: z
    .string()
    .describe('Data field value as a string; use "true"/"false" for checkbox fields'),
  id: z
    .uuid()
    .optional()
    .describe("Data field ID; use the id reported by get_template to target a template field"),
  description: z.string().optional().describe("Data field description"),
  required: z
    .boolean()
    .optional()
    .describe("Whether the field must be filled before the document can be sent for signature"),
  config: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Additional config: `options` (string array) for select, `label` for checkbox"),
});

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// A type alias, not an interface: the SDK's result type has an index signature.
type ToolResult = {
  isError?: boolean;
  content: { type: "text"; text: string }[];
};

export function jsonResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

/** A result the model reads as an error, with the given text. */
export function errorText(text: string): ToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/** A failed call as an error result: see explainError. */
export function errorResult(error: unknown, hints: Record<string, string> = {}): ToolResult {
  return errorText(explainError(error, hints));
}

/**
 * What went wrong, with advice for the model where the API's own error says too little. `hints` is
 * keyed by the API's error message or type (e.g. `workspace_is_not_empty`), or by HTTP status for
 * the errors that carry neither.
 */
export function explainError(error: unknown, hints: Record<string, string> = {}): string {
  const message = errorMessage(error);
  if (!(error instanceof HttpError)) {
    return message;
  }
  const { message: apiMessage, type } = apiError(error);
  const hint = hints[apiMessage ?? ""] ?? hints[type ?? ""] ?? hints[String(error.status)];
  return hint ? `${message}. ${hint}` : message;
}

/** Whether a failed write may have gone through: a timeout, a dropped connection or a 5xx. */
export function mayHaveHappened(error: unknown): boolean {
  return !(error instanceof HttpError) || error.status >= 500;
}

function apiError(error: HttpError): { message?: string; type?: string } {
  const body = error.body;
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return {};
  }
  const details = body.error;
  if (typeof details !== "object" || details === null) {
    return {};
  }
  return {
    message:
      "message" in details && typeof details.message === "string" ? details.message : undefined,
    type: "type" in details && typeof details.type === "string" ? details.type : undefined,
  };
}

/** The API returns lowercase UUIDs, but the input schemas accept either case. */
export function sameId(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && b != null && a.toLowerCase() === b.toLowerCase();
}

export function spaceUrl(appUrl: string, id: string | undefined): string | undefined {
  return id ? `${appUrl}/documents/view/workspace/${id}` : undefined;
}

export function formatDataField(field: TemplateDataField) {
  return {
    id: field.id,
    name: field.name,
    type: field.type,
    value: field.value,
    description: field.description,
    required: field.required,
    config: field.config && {
      label: field.config.label,
      options: field.config.options,
    },
    formatting: field.formatting,
  };
}

export function documentUrl(
  appUrl: string,
  document: { id?: string; title?: string | null; state?: string; type?: string },
): string | undefined {
  if (!document.id) {
    return undefined;
  }
  const route =
    document.state === "draft"
      ? "draft"
      : document.type === "stored_contract"
        ? "stored-contract"
        : "contract";
  return `${appUrl}/${route}/${encodeDocumentTitle(document.title)}/${document.id}`;
}

function encodeDocumentTitle(title: string | null | undefined): string {
  return encodeURIComponent((title || "Untitled").replace(/%/g, "-").replace(/#/g, ""));
}
