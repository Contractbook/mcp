import { z } from "zod";

import { findStep, prepareConfig } from "../automations/catalog.js";
import type { ContractbookClient } from "../contractbook/client.js";
import {
  automationUrl,
  checkListItemPlaceholders,
  configSchema,
  errorResult,
  formatAction,
  hasPlaceholders,
  jsonResult,
  listItemResolversInput,
  loadVariables,
  parseListItemResolvers,
  reviewPlaceholders,
} from "./automation-shared.js";

export const configureAutomationActionConfig = {
  title: "Configure Automation Action",
  description:
    "Sets the config of an action in an unpublished automation, replacing any config it already has. " +
    "Use it after add_automation_action to configure the new action with the variables that call reported, " +
    "or to correct an action configured earlier.",
  inputSchema: z.object({
    automation_id: z.uuid().describe("Automation ID"),
    action_id: z.uuid().describe("Action ID, from add_automation_action"),
    config: configSchema.describe(
      "The complete action config; must follow the config schema of the action's type",
    ),
    list_item_resolvers: listItemResolversInput.optional(),
    name: z.string().min(1).optional().describe("Custom label for the action step"),
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
};

export type ConfigureAutomationActionArgs = z.infer<
  typeof configureAutomationActionConfig.inputSchema
>;

export function configureAutomationActionHandler(client: ContractbookClient, appUrl: string) {
  return async (args: ConfigureAutomationActionArgs) => {
    try {
      const resolvers = parseListItemResolvers(args.list_item_resolvers);
      // The variables an action can use come from the steps before it, not from its own config,
      // so they are fetched alongside the automation; they are only needed to check placeholders.
      const variables = hasPlaceholders(args.config)
        ? loadVariables(client, args.automation_id, args.action_id)
        : undefined;

      const automation = await client.getAutomation(args.automation_id);
      const current = automation.actions?.find((action) => action.id === args.action_id);
      if (!current) {
        throw new Error(
          `Action ${args.action_id} was not found in automation ${args.automation_id}`,
        );
      }
      const definition = findStep("action", current.type);
      if (!definition) {
        throw new Error(`Actions of type ${current.type} cannot be configured with this tool`);
      }

      const config = prepareConfig(definition, args.config, { apiBaseUrl: client.baseUrl });
      checkListItemPlaceholders(
        config,
        resolvers ??
          (current.list_item_resolvers as Record<string, { list_items_id?: unknown }>) ??
          {},
      );

      const response = await client.updateAutomationAction(args.automation_id, args.action_id, {
        name: args.name,
        config,
        list_item_resolvers: resolvers,
      });
      const action = response.actions?.find((item) => item.id === args.action_id) ?? current;

      return jsonResult({
        action: { ...formatAction(action), configured: true },
        ...reviewPlaceholders(config, await variables),
        next_step:
          "Add the next action, or share url with the user: the automation runs only after they review and publish it there.",
        url: automationUrl(appUrl, args.automation_id),
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}
