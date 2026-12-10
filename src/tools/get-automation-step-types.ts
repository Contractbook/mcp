import { z } from "zod";

import {
  actions,
  actionTypes,
  describeStep,
  findStep,
  summarizeStep,
  triggers,
  triggerTypes,
} from "../automations/catalog.js";
import { errorResult, jsonResult } from "./automation-shared.js";

/** A full description runs to several thousand characters, so they are not handed out wholesale. */
const MAX_TYPES = 5;

export const getAutomationStepTypesConfig = {
  title: "Get Automation Step Types",
  description:
    "Describes the building blocks of a Contractbook automation: one trigger that starts it, followed by actions that run in order. " +
    "Without `types` it lists every trigger and action type with a one-line summary. " +
    "With `types` it returns, for each, the JSON schema of its config, an example, and the variables it makes available to later actions. " +
    "Call it before create_automation to choose the steps and to learn the trigger's config; " +
    "ask in full only for the types you are about to use.",
  inputSchema: z.object({
    types: z
      .array(z.enum([...triggerTypes, ...actionTypes]))
      .min(1)
      .max(MAX_TYPES)
      .optional()
      .describe(
        `Trigger or action types to describe in full, at most ${MAX_TYPES} at a time. ` +
          "An action's schema is also returned by add_automation_action, so it rarely needs to be asked for here",
      ),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: false,
  },
};

export type GetAutomationStepTypesArgs = z.infer<typeof getAutomationStepTypesConfig.inputSchema>;

const placeholders =
  "A step's config can use values produced by the trigger and by earlier actions through placeholders of the form " +
  "`{{ <step_id>:<entity>:<field> }}`, where <step_id> is the ID of that trigger or action. " +
  "add_automation_action reports the values available to an action.";

export function getAutomationStepTypesHandler() {
  return async (args: GetAutomationStepTypesArgs) => {
    try {
      if (!args.types) {
        return jsonResult({
          triggers: triggers.map(summarizeStep),
          actions: actions.map(summarizeStep),
          placeholders,
        });
      }
      return jsonResult({
        steps: [...new Set(args.types)].map((type) => {
          const trigger = findStep("trigger", type);
          return trigger
            ? describeStep("trigger", trigger)
            : describeStep("action", findStep("action", type)!);
        }),
        placeholders,
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}
