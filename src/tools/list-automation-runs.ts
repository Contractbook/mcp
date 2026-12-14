import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import { automationHistoryUrl, automationUrl, nonEmpty } from "./automation-shared.js";
import { errorResult, jsonResult } from "./shared.js";

const automationRunStatuses = [
  "started",
  "success",
  "partial_success",
  "failure",
  "skipped",
  "execution_threshold_exceeded",
] as const;

/** The API serves this many runs of an automation and no more. */
const servedRuns = 100;
const maxErrorTextLength = 500;

export const listAutomationRunsConfig = {
  title: "List Automation Runs",
  description:
    "Lists the recent runs of one automation, newest first, each with its status and, for a failed run, the error. " +
    "Contractbook serves the 100 most recent runs here, so older ones cannot be checked: older_runs_exist says when there may be more, " +
    "and then no failure among these runs does not mean the automation never failed. " +
    "Statuses: success, failure, started (running, or stuck if it started long ago), skipped (a condition stopped the run before any action), " +
    "partial_success (a condition stopped it after some actions) and execution_threshold_exceeded (the automation ran too often and was stopped). " +
    "error_type of a failed run is one of invalid_config, invalid_data, integration_auth_failure, integration_request_failure, " +
    "integration_bad_request, integration_no_permissions, subscription_limit_exceeded or unexpected_error. " +
    "error_details is shortened here; get_automation_run returns it in full. " +
    "checked_runs and status_counts cover every run Contractbook served, matching_runs the ones that pass the statuses filter, of which runs holds up to limit. " +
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
      .max(servedRuns)
      .optional()
      .describe("Maximum number of runs to return, 1 to 100 (default 20)"),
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
        older_runs_exist: all.length >= servedRuns,
        status_counts: countBy(all.map((run) => run.status ?? "unknown")),
        matching_runs: matching.length,
        runs: matching.slice(0, args.limit ?? 20).map((run) => ({
          id: run.id,
          status: run.status,
          error_type: run.error_type ?? undefined,
          error_details: shortened(nonEmpty(run.error_details)),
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

/** A failed webhook or integration call stores the whole response body in the error. */
function shortened(details: Record<string, unknown> | undefined) {
  if (!details) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(details).map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return [
        key,
        text.length > maxErrorTextLength ? `${text.slice(0, maxErrorTextLength)}…` : value,
      ];
    }),
  );
}
