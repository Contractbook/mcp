import { z } from "zod";

export type StepConfig = Record<string, unknown>;

export interface StepContext {
  apiBaseUrl: string;
}

export interface StepDefinition {
  type: string;
  summary: string;
  /** Third-party integration the account must have connected for the step to work. */
  integration?: string;
  config: z.ZodType<StepConfig>;
  example: StepConfig;
  /** What the step exposes to later steps, as `{{ <step_id>:<entity>:<field> }}` placeholders. */
  variables: string;
  notes?: string[];
  /** Adds the values the server expects but the caller cannot know. */
  prepare?: (config: StepConfig, context: StepContext) => StepConfig;
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

// Neither part may run past the closing braces, or one "placeholder" could swallow several.
const ENTITY = "(?:(?! \\}\\})[^:])+";
const FIELD = "(?:(?! \\}\\}).)+";

const PLACEHOLDER = `\\{\\{ (?:list_item:${UUID}:)?${UUID}:${ENTITY}:${FIELD} \\}\\}`;

const wholePlaceholderPattern = new RegExp(`^${PLACEHOLDER}$`);

export const placeholderPattern = new RegExp(PLACEHOLDER, "g");

const placeholderParts = new RegExp(
  `^\\{\\{ (?:list_item:(${UUID}):)?(${UUID}):(${ENTITY}):(${FIELD}) \\}\\}$`,
);

export interface PlaceholderParts {
  /** Set only for a list item placeholder. */
  resolverId?: string;
  stepId: string;
  /** A group of variables such as `document`, or the list a list item placeholder reads. */
  entity: string;
  field: string;
}

export function parsePlaceholder(text: string): PlaceholderParts | undefined {
  const match = placeholderParts.exec(text);
  return match
    ? { resolverId: match[1], stepId: match[2], entity: match[3], field: match[4] }
    : undefined;
}

export const placeholder = z
  .string()
  .regex(wholePlaceholderPattern, "must be a single variable placeholder");

/** Text that may mix literal characters with variable placeholders. */
export const template = z.string();

/** Text with at least one placeholder in it, for values whose literal form is checked separately. */
export const withPlaceholder = z
  .string()
  .regex(new RegExp(PLACEHOLDER), "must contain a variable placeholder");

export const emailOrPlaceholder = z.union([z.email(), placeholder], {
  error: "must be one email address or a single variable placeholder",
});

// A label is the last part of a placeholder, so it cannot hold what delimits one.
export const variableLabel = z
  .string()
  .min(1)
  .regex(/^[^{}:]+$/, "must not contain {, } or :");

export const documentId = z
  .union([z.uuid(), placeholder], {
    error: "must be a document ID (UUID) or a single variable placeholder",
  })
  .describe(
    "Document to act on: a document ID, or more often a placeholder such as the trigger's `document:id`",
  );

export const selectedRelationships = z
  .array(z.string())
  .optional()
  .describe(
    "API names of related Salesforce objects to load as variables, e.g. Owner, Account, RecordType, Contacts or a custom reference field; none by default",
  );

const templateId = z.uuid().describe("Template ID (UUID, not a slug), from list_templates");

const specificDocumentId = z.uuid().describe("Document ID (UUID)");

/**
 * The `document_level` scope shared by the document triggers, with `extra` keys on every branch.
 */
export function documentScope<Extra extends z.ZodRawShape>(extra: Extra) {
  return z.discriminatedUnion("document_level", [
    z.strictObject({
      document_level: z.literal("all").describe("Every document the user can access"),
      ...extra,
    }),
    z.strictObject({
      document_level: z
        .literal("from_template")
        .describe("Only documents created from one template"),
      template_id: templateId,
      ...extra,
    }),
    z.strictObject({
      document_level: z.literal("specific").describe("Only one document"),
      document_id: specificDocumentId,
      ...extra,
    }),
  ]);
}

/** The `draft_level` scope of the draft triggers, which has no single-document option. */
export const draftScope = z.discriminatedUnion("draft_level", [
  z.strictObject({
    draft_level: z.literal("all").describe("Every draft the user can access"),
  }),
  z.strictObject({
    draft_level: z.literal("from_template").describe("Only drafts created from one template"),
    template_id: templateId,
  }),
]);

export const documentVariables =
  "`document` (id, title, state, language, document_url, message, source_template_id, version, inserted_at; " +
  "contracts add tags, note, signed_at, sent_for_signature_at), " +
  "`document.data_fields` (one per data field, by name, e.g. `{{ <step_id>:document.data_fields:Contract value }}`), " +
  "`document_owner` (id, full_name, email) and the `document.party` list " +
  "(type, email, reference, name, title, number, address, representative, is_latest_signature)";
