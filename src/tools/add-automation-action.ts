import { z } from "zod";

import { actionTypes, describeStep, findStep, prepareConfig } from "../automations/catalog.js";
import type { AutomationAction, ContractbookClient } from "../contractbook/client.js";
import {
  automationUrl,
  checkListItemPlaceholders,
  configSchema,
  errorResult,
  formatAction,
  hasPlaceholders,
  inSequence,
  jsonResult,
  listItemResolversInput,
  loadVariables,
  parseListItemResolvers,
  presentVariables,
  reviewPlaceholders,
} from "./automation-shared.js";

export const addAutomationActionConfig = {
  title: "Add Automation Action",
  description:
    "Adds an action to an unpublished automation, by default after the existing ones. " +
    "Without `config` the action is added unconfigured and the response returns what is needed to configure it: " +
    "the config schema of its type and available_variables, the values from the trigger and earlier actions it can use as placeholders. " +
    "Then call configure_automation_action. " +
    "Pass `config` here only when every placeholder it needs is already known from an earlier response.",
  inputSchema: z.object({
    automation_id: z.uuid().describe("Automation ID, from create_automation"),
    type: z.enum(actionTypes).describe("Action type, from get_automation_step_types"),
    name: z.string().min(1).optional().describe("Custom label for the action step"),
    config: configSchema
      .optional()
      .describe("Action config; must follow the config schema of this action type"),
    list_item_resolvers: listItemResolversInput.optional(),
    position: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("1-based position among the actions; later actions shift down (default: last)"),
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
};

export type AddAutomationActionArgs = z.infer<typeof addAutomationActionConfig.inputSchema>;

export function addAutomationActionHandler(client: ContractbookClient, appUrl: string) {
  return async (args: AddAutomationActionArgs) => {
    try {
      const definition = findStep("action", args.type)!;
      const resolvers = parseListItemResolvers(args.list_item_resolvers) ?? {};
      const config =
        args.config && prepareConfig(definition, args.config, { apiBaseUrl: client.baseUrl });
      if (config) {
        checkListItemPlaceholders(config, resolvers);
      }

      // The position comes from a read, so two additions to one automation must not overlap.
      const action = await inSequence(args.automation_id, async () => {
        const automation = await client.getAutomation(args.automation_id);
        const existing = automation.actions ?? [];
        const order = args.position ?? existing.length + 1;
        const response = await client.createAutomationAction(args.automation_id, {
          type: args.type,
          name: args.name,
          action_order: order,
          config: config ?? {},
          list_item_resolvers: resolvers,
        });
        return findAdded(existing, response.actions ?? [], args.type, order);
      });
      const url = automationUrl(appUrl, args.automation_id);

      if (!config) {
        const { config_schema, config_example, notes } = describeStep("action", definition);
        return jsonResult({
          action: { ...formatAction(action), configured: false },
          config_schema,
          config_example,
          notes,
          available_variables: presentVariables(
            await loadVariables(client, args.automation_id, action.id),
          ),
          next_step:
            "Call configure_automation_action with this action's id and a config that follows config_schema, " +
            "using available_variables for values that come from earlier steps.",
          url,
        });
      }

      // The variables are only needed to check placeholders against.
      const available = hasPlaceholders(config)
        ? await loadVariables(client, args.automation_id, action.id)
        : undefined;
      return jsonResult({
        action: { ...formatAction(action), configured: true },
        ...reviewPlaceholders(config, available),
        next_step:
          "Add the next action, or share url with the user: the automation runs only after they review and publish it there.",
        url,
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}

/**
 * The response lists every action. Someone may have added one in the builder since the automation
 * was read, so the new action is the unseen one of this type, at the position asked for if several are.
 */
function findAdded(
  before: AutomationAction[],
  after: AutomationAction[],
  type: string,
  order: number,
): AutomationAction {
  const known = new Set(before.map((action) => action.id));
  const unseen = after.filter((action) => !known.has(action.id) && action.type === type);
  const added = unseen.find((action) => action.action_order === order) ?? unseen[0];
  if (!added?.id) {
    throw new Error("Contractbook did not return the new action");
  }
  return added;
}
