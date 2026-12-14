import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import { automationHistoryUrl, automationUrl, nonEmpty } from "./automation-shared.js";
import { errorResult, jsonResult } from "./shared.js";

export const getAutomationRunConfig = {
  title: "Get Automation Run",
  description:
    "Returns one run of an automation step by step: the run's status and error, the trigger and the status of every action, in the order they ran. " +
    "Use it to find out why a run failed. The run's error_type and error_details name the cause, " +
    "and the failing action is the one with status failure; actions after it have status not_started. " +
    "If no action has status failure, the trigger failed or the run never reached the actions. " +
    "An action with status interrupt was stopped by its condition, which is not an error; the actions after it have status skipped. " +
    "error_details can be missing: Contractbook does not explain an unexpected_error. " +
    "The actions are shown as they are now, so one that was renamed or removed since the run can look different from when it ran. " +
    "url opens this run in the automation's history in Contractbook and automation_url opens the automation in the builder, where the user can fix a step; share both. " +
    "Set include_data to also get what the trigger received, what each step produced and each step's execution details, " +
    "such as the conditions that stopped an interrupted action. That data can be large and can hold document and contact data, " +
    "and for webhook steps the request body, so ask for it only when the statuses and the error do not explain the run.",
  inputSchema: z.object({
    automation_id: z.uuid().describe("Automation ID, from list_automations"),
    run_id: z.uuid().describe("Run ID, from list_automation_runs"),
    include_data: z
      .boolean()
      .optional()
      .describe(
        "Also return the trigger's input and the output and execution details of the trigger and of each action. Default false",
      ),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export type GetAutomationRunArgs = z.infer<typeof getAutomationRunConfig.inputSchema>;

export function getAutomationRunHandler(client: ContractbookClient, appUrl: string) {
  return async (args: GetAutomationRunArgs) => {
    try {
      const run = await client.getAutomationRun(args.automation_id, args.run_id);
      return jsonResult({
        id: run.id,
        automation_id: run.automation_id,
        status: run.status,
        error_type: run.error_type ?? undefined,
        error_details: nonEmpty(run.error_details),
        started_at: run.inserted_at,
        updated_at: run.updated_at,
        url: automationHistoryUrl(appUrl, args.automation_id, args.run_id),
        automation_url: automationUrl(appUrl, args.automation_id),
        trigger: {
          id: run.trigger?.id,
          type: run.trigger?.type,
          name: run.trigger?.name ?? undefined,
          ...(args.include_data && {
            input: nonEmpty(run.trigger_input),
            output: nonEmpty(run.trigger_output),
            execution_details: nonEmpty(run.trigger_execution_details),
          }),
        },
        actions: (run.action_history ?? []).map((step) => ({
          id: step.action?.id,
          type: step.action?.type,
          name: step.action?.name ?? undefined,
          status: step.status,
          ...(args.include_data && {
            output: nonEmpty(step.action_output),
            execution_details: withoutHeaderValues(nonEmpty(step.execution_details)),
          }),
        })),
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}

/** A webhook action stores the headers it sent, and those often carry a credential. */
function withoutHeaderValues(details: Record<string, unknown> | undefined) {
  if (!details || !Array.isArray(details.additional_headers)) {
    return details;
  }
  return {
    ...details,
    additional_headers: details.additional_headers.map((header: unknown) =>
      Array.isArray(header) ? [header[0], "[hidden]"] : "[hidden]",
    ),
  };
}
