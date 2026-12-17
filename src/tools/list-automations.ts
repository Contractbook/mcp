import { z } from "zod";

import type { Automation, ContractbookClient } from "../contractbook/client.js";
import { automationHistoryUrl, automationUrl } from "./automation-shared.js";
import { errorResult, jsonResult } from "./shared.js";

const failedRunStatuses = ["failure", "execution_threshold_exceeded"];
const failedUnpublishReasons = ["circuit_breaker", "integration_disconnected"];

export const listAutomationsConfig = {
  title: "List Automations",
  description:
    "Lists the user's automations with how each one is doing: whether it is published, how many times it has run and the status of its last run. " +
    "Covers the automations of the API key's user, not those of colleagues. " +
    "The last run is the one that changed last, which is not always the one that started last. " +
    "last_run_status is a run status as explained in list_automation_runs, where a run's started_at tells a running run from a stuck one. " +
    "unpublish_reason tells why an unpublished automation is off: manual (the user turned it off), " +
    "circuit_breaker (Contractbook turned it off after it ran too often) or integration_disconnected (the integration it uses was disconnected). " +
    "url opens an automation in Contractbook's builder and history_url its run history; share them so the user can click through. " +
    "Publishing and unpublishing are done by the user in the builder, not through these tools. " +
    "Only the last run is reported, so an automation can have failed before it: list_automation_runs shows its recent runs. " +
    "total counts all the user's automations, also when only_problems returns fewer.",
  inputSchema: z.object({
    only_problems: z
      .boolean()
      .optional()
      .describe(
        "Return only automations whose last run failed or that Contractbook turned off (circuit_breaker, integration_disconnected). " +
          "A run left in started is not counted (default false)",
      ),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export type ListAutomationsArgs = z.infer<typeof listAutomationsConfig.inputSchema>;

export function listAutomationsHandler(client: ContractbookClient, appUrl: string) {
  return async (args: ListAutomationsArgs) => {
    try {
      const response = await client.listAutomations();
      const all = response.automations ?? [];
      const automations = args.only_problems ? all.filter(hasProblem) : all;
      return jsonResult({
        total: all.length,
        automations: automations.map((automation) => ({
          id: automation.id,
          name: automation.name,
          published: automation.published,
          unpublish_reason: automation.unpublish_reason ?? undefined,
          total_runs: automation.total_runs,
          last_run_status: automation.last_execution_status ?? undefined,
          trigger: automation.trigger?.type,
          actions: (automation.actions ?? []).map((action) => action.type),
          url: automation.id && automationUrl(appUrl, automation.id),
          history_url: automation.id && automationHistoryUrl(appUrl, automation.id),
        })),
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}

function hasProblem(automation: Automation): boolean {
  return (
    failedRunStatuses.includes(automation.last_execution_status ?? "") ||
    failedUnpublishReasons.includes(automation.unpublish_reason ?? "")
  );
}
