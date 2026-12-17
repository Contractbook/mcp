import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import {
  automationHistoryUrl,
  automationUrl,
  errorDetailsWithin,
  withStepLabels,
} from "./automation-shared.js";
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
const SERVED_RUNS = 100;
/** For a run's whole error_details as JSON, so 100 runs that failed alike stay small. */
const MAX_LISTED_ERROR_LENGTH = 300;

export const listAutomationRunsConfig = {
  title: "List Automation Runs",
  description:
    "Lists the recent runs of one automation, newest first, each with its status and, for a failed run, the error. " +
    `Contractbook serves only the ${SERVED_RUNS} most recent runs: older_runs_exist says when there may be more, ` +
    "and then no failure among them does not mean the automation never failed. " +
    "Run statuses: success; failure; started (running, or stuck if it started long ago); " +
    "skipped (a condition stopped the run before any action other than a condition ran) and partial_success (after some had), neither an error; " +
    "execution_threshold_exceeded (the automation ran too often and was stopped). " +
    `Each run's error_details is cut here to about ${MAX_LISTED_ERROR_LENGTH} characters in all, saying how long a cut value was, ` +
    "and a step id in it is written step. get_automation_run with a run's id returns more of it and names the step that failed. " +
    "checked_runs and status_counts cover every run served, matching_runs those that pass statuses, of which runs holds up to limit. " +
    "history_url opens the run history in Contractbook, each run's url that run, and automation_url the builder.",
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
      .max(SERVED_RUNS)
      .optional()
      .describe(`Maximum number of runs to return (default 20, max ${SERVED_RUNS})`),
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
        older_runs_exist: all.length >= SERVED_RUNS,
        status_counts: countBy(all.map((run) => run.status ?? "unknown")),
        matching_runs: matching.length,
        runs: matching.slice(0, args.limit ?? 20).map((run) => ({
          id: run.id,
          status: run.status,
          error_type: run.error_type ?? undefined,
          // The API lists runs without their steps, so a step here cannot be named by its place.
          error_details: errorDetailsWithin(
            withStepLabels(run.error_details),
            MAX_LISTED_ERROR_LENGTH,
          ),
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
