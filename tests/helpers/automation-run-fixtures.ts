import { automationId, triggerId } from "./automation-fixtures.js";

export const failedRunId = "a1b2c3d4-0000-4000-8000-000000000001";
export const okRunId = "a1b2c3d4-0000-4000-8000-000000000002";
export const skippedRunId = "a1b2c3d4-0000-4000-8000-000000000003";

export const failure = {
  error_type: "integration_auth_failure",
  error_details: { message: "HubSpot account is not connected" },
};

/**
 * One entry of `GET /automations/:id/history`, which the single-run endpoint extends. The data is
 * what a contract_signed trigger stores: its output is keyed by placeholders that name the trigger.
 */
export function run(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    automation_id: automationId,
    status,
    error_type: null,
    error_details: {},
    trigger: null,
    trigger_input: { contract_id: "doc-1" },
    trigger_output: {
      [`{{ ${triggerId}:document:id }}`]: "doc-1",
      [`{{ ${triggerId}:document:title }}`]: "Lease",
    },
    trigger_execution_details: { signature_level: "final" },
    inserted_at: "2026-12-10T08:00:00.000000Z",
    updated_at: "2026-12-10T08:00:02.000000Z",
    ...extra,
  };
}

export function runUrl(runId: string) {
  return `https://app.test/automations-hub#automation-history=${automationId}&automation-history-entry=${runId}`;
}
