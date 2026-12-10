import { z } from "zod";

import { actions } from "./actions.js";
import type { StepConfig, StepContext, StepDefinition } from "./common.js";
import { triggers } from "./triggers.js";

export type StepKind = "trigger" | "action";

function types(definitions: StepDefinition[]): [string, ...string[]] {
  return definitions.map((definition) => definition.type) as [string, ...string[]];
}

export const triggerTypes = types(triggers);

export const actionTypes = types(actions);

export function findStep(kind: StepKind, type: string | undefined): StepDefinition | undefined {
  return (kind === "trigger" ? triggers : actions).find((definition) => definition.type === type);
}

export function summarizeStep(definition: StepDefinition) {
  return {
    type: definition.type,
    summary: definition.summary,
    requires_integration: definition.integration,
  };
}

const PLACEHOLDER_PATTERN = "\\{\\{ (?:list_item:";

/**
 * Drops what a reader of the schema does not need: the long patterns that only restate a format or
 * spell out the placeholder syntax, and the integer bounds that only say "a safe integer".
 */
function trimSchema(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(trimSchema);
  }
  if (node === null || typeof node !== "object") {
    return node;
  }
  const { $schema: _dialect, ...schema } = node as Record<string, unknown>;
  if (typeof schema.pattern === "string") {
    if (schema.pattern.includes(PLACEHOLDER_PATTERN)) {
      schema.description ??= schema.pattern.startsWith("^")
        ? "A single variable placeholder"
        : "Text with a variable placeholder in it";
      delete schema.pattern;
    } else if (schema.format !== undefined) {
      delete schema.pattern;
    }
  }
  if (schema.maximum === Number.MAX_SAFE_INTEGER) {
    delete schema.maximum;
  }
  if (schema.minimum === Number.MIN_SAFE_INTEGER) {
    delete schema.minimum;
  }
  for (const [key, value] of Object.entries(schema)) {
    schema[key] = trimSchema(value);
  }
  return schema;
}

export function describeStep(kind: StepKind, definition: StepDefinition) {
  return {
    kind,
    ...summarizeStep(definition),
    config_schema: trimSchema(z.toJSONSchema(definition.config)),
    config_example: definition.example,
    variables: definition.variables,
    notes: definition.notes,
  };
}

export class InvalidStepConfigError extends Error {
  constructor(type: string, error: z.ZodError) {
    super(
      `Invalid config for ${type}:\n${z.prettifyError(error)}\n` +
        `Call get_automation_step_types with types ["${type}"] for the config schema and an example.`,
    );
    this.name = "InvalidStepConfigError";
  }
}

/** Checks a config against its step type and returns it in the shape the API stores. */
export function prepareConfig(
  definition: StepDefinition,
  config: StepConfig,
  context: StepContext,
): StepConfig {
  const result = definition.config.safeParse(config);
  if (!result.success) {
    throw new InvalidStepConfigError(definition.type, result.error);
  }
  return definition.prepare ? definition.prepare(result.data, context) : result.data;
}

export { actions, triggers };
