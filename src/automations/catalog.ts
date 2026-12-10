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

// The patterns that restate a format or spell out the placeholder syntax are a quarter of a schema's size.
function configSchema(definition: StepDefinition) {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(definition.config, {
    override: ({ jsonSchema }) => {
      if (typeof jsonSchema.pattern === "string") {
        if (jsonSchema.pattern.includes(PLACEHOLDER_PATTERN)) {
          jsonSchema.description ??= jsonSchema.pattern.startsWith("^")
            ? "A single variable placeholder"
            : "Text with a variable placeholder in it";
          delete jsonSchema.pattern;
        } else if (jsonSchema.format !== undefined) {
          delete jsonSchema.pattern;
        }
      }
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) {
        delete jsonSchema.maximum;
      }
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) {
        delete jsonSchema.minimum;
      }
    },
  });
  return schema;
}

export function describeStep(kind: StepKind, definition: StepDefinition) {
  return {
    kind,
    ...summarizeStep(definition),
    config_schema: configSchema(definition),
    config_example: definition.example,
    variables: definition.variables,
    notes: definition.notes,
  };
}

export function prepareConfig(
  definition: StepDefinition,
  config: StepConfig,
  context: StepContext,
): StepConfig {
  const result = definition.config.safeParse(config);
  if (!result.success) {
    throw new Error(
      `Invalid config for ${definition.type}:\n${z.prettifyError(result.error)}\n` +
        `Call get_automation_step_types with types ["${definition.type}"] for the config schema and an example.`,
    );
  }
  return definition.prepare ? definition.prepare(result.data, context) : result.data;
}

export { actions, triggers };
