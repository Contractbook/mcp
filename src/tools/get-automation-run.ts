import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import {
  automationHistoryUrl,
  automationUrl,
  nonEmpty,
  shortenedErrorDetails,
} from "./automation-shared.js";
import { errorResult, jsonResult } from "./shared.js";

const MAX_ERROR_LENGTH = 20_000;
const HIDDEN = "[hidden]";

export const getAutomationRunConfig = {
  title: "Get Automation Run",
  description:
    "Returns one run step by step: its status and error, then the trigger and each action in run order with its status. " +
    `error_type and error_details give the cause; error_details is cut after ${MAX_ERROR_LENGTH} characters and can be missing. ` +
    "In a failed run the failing action has status failure and later ones not_started; " +
    "if none failed, the trigger failed or the run never reached the actions. " +
    "interrupt means a condition stopped the run, not an error; later actions are then skipped. " +
    "Steps show their current names, also an action since removed from the builder. " +
    "url opens this run in Contractbook and automation_url the builder, where the user can fix a step; share both. " +
    "include_data adds what the trigger received and each step produced and recorded, such as an interrupted action's unmet conditions " +
    "or the body a webhook action sent. Its target URL is cut to the origin; header values and a webhook trigger's webhook_id are hidden. " +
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

// Steps carry no ids: an action id would invite configure_automation_action on a config no
// tool has shown, and the order of the steps already says which one failed.
export function getAutomationRunHandler(client: ContractbookClient, appUrl: string) {
  return async (args: GetAutomationRunArgs) => {
    try {
      const run = await client.getAutomationRun(args.automation_id, args.run_id);
      return jsonResult({
        id: run.id,
        automation_id: run.automation_id,
        status: run.status,
        error_type: run.error_type ?? undefined,
        error_details: shortenedErrorDetails(run.error_details, MAX_ERROR_LENGTH),
        started_at: run.inserted_at,
        updated_at: run.updated_at,
        url: automationHistoryUrl(appUrl, args.automation_id, args.run_id),
        automation_url: automationUrl(appUrl, args.automation_id),
        trigger: {
          type: run.trigger?.type,
          name: run.trigger?.name ?? undefined,
          ...(args.include_data && {
            input: withoutWebhookId(nonEmpty(run.trigger_input)),
            output: nonEmpty(run.trigger_output),
            execution_details: withoutWebhookId(nonEmpty(run.trigger_execution_details)),
          }),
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
      });
    } catch (error) {
      return errorResult(error);
    }
  };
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
