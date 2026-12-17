import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import type { AutomationRun, ContractbookClient } from "../contractbook/client.js";
import {
  automationHistoryUrl,
  automationUrl,
  nonEmpty,
  shortenedErrorDetails,
  withStepLabels,
} from "./automation-shared.js";
import { errorResult, jsonResult } from "./shared.js";

const MAX_ERROR_LENGTH = 20_000;
const HIDDEN = "[hidden]";

export const getAutomationRunConfig = {
  title: "Get Automation Run",
  description:
    "Returns one run step by step: its status and error, then the trigger and each action in run order with its status. " +
    `error_type and error_details give the cause; error_details can be missing, and each of its values is cut after ${MAX_ERROR_LENGTH} characters. ` +
    "In a failed run the failing action has status failure and later ones not_started; " +
    "if none failed, the trigger failed or the run never reached the actions. " +
    "interrupt means a condition stopped the run, not an error; later actions are then skipped. " +
    "Steps show their current names, also an action since removed from the builder. " +
    "A step is named by its place in the run, not its id: in a placeholder such as {{ action 1:document:Price }}, " +
    "trigger is the trigger and action N the Nth of actions; step is a step that is not in this run, such as one removed before it. " +
    "url opens this run in Contractbook and automation_url the builder, where the user can fix a step; share both. " +
    "include_data adds what the trigger received and each step produced and recorded, such as an interrupted action's unmet conditions " +
    "or the body a webhook action sent. Its target URL is cut to the origin; header values and a webhook trigger's webhook_id are hidden; " +
    "data nested deeper than about 60 levels is replaced by a note. " +
    "The trigger's execution_details are left out when they repeat its input. " +
    "That can be large and hold document and contact data; ask for it only if statuses and error do not explain the run.",
  inputSchema: z.object({
    automation_id: z.uuid().describe("Automation ID, from list_automations"),
    run_id: z.uuid().describe("Run ID, from list_automation_runs"),
    include_data: z
      .boolean()
      .optional()
      .describe(
        "Also return what the trigger received and what each step produced and recorded (default false)",
      ),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export type GetAutomationRunArgs = z.infer<typeof getAutomationRunConfig.inputSchema>;

// Steps carry no ids, and an id inside the run's data is replaced by the step's place in the run
// (see withStepLabels): the order of the steps already says which one failed.
export function getAutomationRunHandler(client: ContractbookClient, appUrl: string) {
  return async (args: GetAutomationRunArgs) => {
    try {
      const run = await client.getAutomationRun(args.automation_id, args.run_id);
      const labels = stepLabels(run);
      // Run data is relabelled before it is cut, measured or compared: relabelling also bounds its
      // depth, and cutting first could split a placeholder and show part of a step id. Only what
      // is returned is relabelled, so without include_data what the trigger received is not walked.
      const label = <Value>(value: Value): Value => withStepLabels(value, labels);
      const result = {
        id: run.id,
        automation_id: run.automation_id,
        status: run.status,
        error_type: run.error_type ?? undefined,
        error_details: shortenedErrorDetails(label(run.error_details), MAX_ERROR_LENGTH),
        started_at: run.inserted_at,
        updated_at: run.updated_at,
        url: automationHistoryUrl(appUrl, args.automation_id, args.run_id),
        automation_url: automationUrl(appUrl, args.automation_id),
        trigger: {
          type: run.trigger?.type,
          name: run.trigger?.name ?? undefined,
          ...(args.include_data && triggerData(run, label)),
        },
        actions: (run.action_history ?? []).map((step) => ({
          type: step.action?.type,
          name: step.action?.name ?? undefined,
          status: step.status,
          ...(args.include_data && {
            output: nonEmpty(step.action_output),
            execution_details: withoutWebhookSecrets(nonEmpty(step.execution_details)),
          }),
        })),
      };
      return jsonResult(label(result));
    } catch (error) {
      return errorResult(error);
    }
  };
}

function triggerData(run: AutomationRun, label: <Value>(value: Value) => Value) {
  const input = label(withoutWebhookId(nonEmpty(run.trigger_input)));
  const details = label(withoutWebhookId(nonEmpty(run.trigger_execution_details)));
  return {
    input,
    output: nonEmpty(run.trigger_output),
    // A webhook trigger records what it received as both.
    execution_details: isDeepStrictEqual(details, input) ? undefined : details,
  };
}

/** The run's own steps, named by their place in it: the trigger, then action 1, action 2, ... */
function stepLabels(run: AutomationRun): Map<string, string> {
  const labels = new Map<string, string>();
  if (run.trigger?.id) {
    labels.set(run.trigger.id, "trigger");
  }
  for (const [index, step] of (run.action_history ?? []).entries()) {
    if (step.action?.id) {
      labels.set(step.action.id, `action ${index + 1}`);
    }
  }
  return labels;
}

/** A webhook trigger's id is the path of the URL that starts the automation, which needs no key. */
function withoutWebhookId(data: Record<string, unknown> | undefined) {
  return data && "webhook_id" in data ? { ...data, webhook_id: HIDDEN } : data;
}

/**
 * A webhook action stores the URL and the headers it sent. Slack, Teams and Zapier put their
 * secret in the URL's path and headers often carry a credential, so only the URL's origin and
 * the header names are kept.
 */
function withoutWebhookSecrets(details: Record<string, unknown> | undefined) {
  if (!details) {
    return details;
  }
  return {
    ...details,
    ...(typeof details.url === "string" && { url: originOf(details.url) }),
    ...(Array.isArray(details.additional_headers) && {
      additional_headers: details.additional_headers.map((header: unknown) =>
        Array.isArray(header) ? [header[0], HIDDEN] : HIDDEN,
      ),
    }),
  };
}

function originOf(url: string): string {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? HIDDEN : origin;
  } catch {
    return HIDDEN;
  }
}
