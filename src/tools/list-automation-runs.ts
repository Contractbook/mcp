import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import { automationHistoryUrl, automationUrl } from "./automation-shared.js";
import { errorResult, jsonResult } from "./shared.js";

export const automationRunStatuses = [
  "started",
  "success",
  "partial_success",
  "failure",
  "skipped",
  "execution_threshold_exceeded",
] as const;

export const listAutomationRunsConfig = {
  title: "List Automation Runs",
  description:
    "Lists the recent runs of one automation, newest first, each with its status and, for a failed run, the error. " +
    "Contractbook keeps the 100 most recent runs available here, so older ones cannot be checked. " +
    "Statuses: success, failure, started (still running), skipped (a condition stopped the run before any action), " +
    "partial_success (a condition stopped it after some actions) and execution_threshold_exceeded (the automation ran too often and was stopped). " +
    "error_type of a failed run is one of invalid_config, invalid_data, integration_auth_failure, integration_request_failure, " +
    "integration_bad_request, integration_no_permissions, subscription_limit_exceeded or unexpected_error. " +
    "Every run has a url that opens it in the automation's history in Contractbook, and automation_url opens the automation in the builder. " +
    "Use get_automation_run with a run's id to see which step failed and what each step did.",
  inputSchema: z.object({
    automation_id: z.uuid().describe("Automation ID, from list_automations"),
    statuses: z
      .array(z.enum(automationRunStatuses))
      .min(1)
      .optional()
      .describe('Return only runs with one of these statuses, for example ["failure"]'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Maximum number of runs to return (default 20)"),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export type ListAutomationRunsArgs = z.infer<typeof listAutomationRunsConfig.inputSchema>;

export function listAutomationRunsHandler(client: ContractbookClient, appUrl: string) {
  return async (args: ListAutomationRunsArgs) => {
    try {
      const response = await client.listAutomationRuns(args.automation_id);
      const all = response.automation_history ?? [];
      const statuses: readonly string[] | undefined = args.statuses;
      const matching = statuses ? all.filter((run) => statuses.includes(run.status ?? "")) : all;
      return jsonResult({
        automation_id: args.automation_id,
        automation_url: automationUrl(appUrl, args.automation_id),
        history_url: automationHistoryUrl(appUrl, args.automation_id),
        checked_runs: all.length,
        status_counts: countBy(all.map((run) => run.status ?? "unknown")),
        matching_runs: matching.length,
        runs: matching.slice(0, args.limit ?? 20).map((run) => ({
          id: run.id,
          status: run.status,
          error_type: run.error_type ?? undefined,
          error_details: nonEmpty(run.error_details),
          started_at: run.inserted_at,
          updated_at: run.updated_at,
          url: run.id && automationHistoryUrl(appUrl, args.automation_id, run.id),
        })),
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
}

export function nonEmpty<Value extends Record<string, unknown>>(
  value: Value | null | undefined,
): Value | undefined {
  return value && Object.keys(value).length > 0 ? value : undefined;
}
