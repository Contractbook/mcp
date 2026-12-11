import { z } from "zod";

import { findStep, prepareConfig, triggerTypes } from "../automations/catalog.js";
import type { ContractbookClient, CreateAutomationTriggerRequest } from "../contractbook/client.js";
import { automationUrl, configSchema } from "./automation-shared.js";
import { errorMessage, errorResult, jsonResult } from "./shared.js";

export const createAutomationConfig = {
  title: "Create Automation",
  description:
    "Creates a new automation in Contractbook with its trigger, the event that starts it. " +
    "Call get_automation_step_types first for the trigger's config schema, then add the actions one by one with add_automation_action. " +
    "The automation is created unpublished and does nothing until the user publishes it in Contractbook. " +
    "The response includes the automation's url — share it with the user once the actions are added, so they can review and publish it.",
  inputSchema: z.object({
    name: z.string().min(1).describe("Automation name shown in Contractbook"),
    trigger: z
      .object({
        type: z.enum(triggerTypes).describe("Trigger type, from get_automation_step_types"),
        config: configSchema.describe(
          "Trigger config; must follow the config schema get_automation_step_types reports for this type",
        ),
        name: z.string().min(1).optional().describe("Custom label for the trigger step"),
      })
      .describe("The event that starts the automation"),
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
};

export type CreateAutomationArgs = z.infer<typeof createAutomationConfig.inputSchema>;

export function createAutomationHandler(client: ContractbookClient, appUrl: string) {
  return async (args: CreateAutomationArgs) => {
    try {
      const definition = findStep("trigger", args.trigger.type)!;
      const config = prepareConfig(definition, args.trigger.config, {
        apiBaseUrl: client.baseUrl,
      });

      const automation = await client.createAutomation(args.name);
      if (!automation.id) {
        throw new Error("Contractbook did not return the new automation's ID");
      }
      const trigger = await createTrigger(client, automation.id, {
        type: args.trigger.type,
        name: args.trigger.name,
        config,
      });

      return jsonResult({
        automation: {
          id: automation.id,
          name: automation.name,
          published: false,
          url: automationUrl(appUrl, automation.id),
        },
        trigger: {
          id: trigger.id,
          type: trigger.type,
          name: trigger.name ?? undefined,
          config: trigger.config,
          variables: definition.variables.replaceAll("<step_id>", trigger.id ?? "<step_id>"),
        },
        next_step:
          "Add the actions in order with add_automation_action; its response lists the values each action can use as placeholders. " +
          "The automation stays unpublished until the user publishes it at automation.url.",
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}

/** An automation without a trigger is of no use, so a failed trigger takes the new automation with it. */
async function createTrigger(
  client: ContractbookClient,
  automationId: string,
  trigger: CreateAutomationTriggerRequest,
) {
  try {
    return await client.createAutomationTrigger(automationId, trigger);
  } catch (error) {
    try {
      await client.deleteAutomation(automationId);
    } catch (cleanupError) {
      throw new Error(
        `Could not add the trigger: ${errorMessage(error)}. ` +
          `The automation ${automationId} was left without a trigger because removing it failed too: ${errorMessage(cleanupError)}`,
        { cause: error },
      );
    }
    throw error;
  }
}
