import { describe, expect, it } from "vitest";

import { getAutomationRunHandler } from "../src/tools/get-automation-run.js";
import {
  listAutomationRunsConfig,
  listAutomationRunsHandler,
} from "../src/tools/list-automation-runs.js";
import {
  automationId,
  firstActionId,
  newActionId,
  triggerId,
} from "./helpers/automation-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const failedRunId = "a1b2c3d4-0000-4000-8000-000000000001";
const okRunId = "a1b2c3d4-0000-4000-8000-000000000002";
const skippedRunId = "a1b2c3d4-0000-4000-8000-000000000003";

function run(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    automation_id: automationId,
    status,
    error_type: null,
    error_details: {},
    trigger: null,
    trigger_input: { document_id: "doc-1" },
    trigger_output: { document: { id: "doc-1" } },
    trigger_execution_details: { payload: { secret: "from the caller" } },
    inserted_at: "2026-12-10T08:00:00.000000Z",
    updated_at: "2026-12-10T08:00:02.000000Z",
    ...extra,
  };
}

const failure = {
  error_type: "integration_auth_failure",
  error_details: { message: "HubSpot account is not connected" },
};

const historyRoute = {
  method: "GET",
  path: `/automations/${automationId}/history`,
  response: {
    automation_history: [
      run(failedRunId, "failure", failure),
      run(okRunId, "success"),
      run(skippedRunId, "skipped"),
    ],
  },
};

describe("listAutomationRunsHandler", () => {
  it("lists the runs with their errors, counts and links", async () => {
    const { fetchImpl } = fakeFetch([historyRoute]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId });

    const body = JSON.parse(result.content[0].text);
    expect(body).toMatchObject({
      automation_id: automationId,
      automation_url: `https://app.test/automations-hub#automation-builder=${automationId}`,
      history_url: `https://app.test/automations-hub#automation-history=${automationId}`,
      checked_runs: 3,
      status_counts: { failure: 1, success: 1, skipped: 1 },
      matching_runs: 3,
    });
    expect(body.runs[0]).toEqual({
      id: failedRunId,
      status: "failure",
      error_type: "integration_auth_failure",
      error_details: { message: "HubSpot account is not connected" },
      started_at: "2026-12-10T08:00:00.000000Z",
      updated_at: "2026-12-10T08:00:02.000000Z",
      url: `https://app.test/automations-hub#automation-history=${automationId}&automation-history-entry=${failedRunId}`,
    });
    expect(body.runs[1]).toEqual({
      id: okRunId,
      status: "success",
      started_at: "2026-12-10T08:00:00.000000Z",
      updated_at: "2026-12-10T08:00:02.000000Z",
      url: `https://app.test/automations-hub#automation-history=${automationId}&automation-history-entry=${okRunId}`,
    });
  });

  it("filters by status and still counts every run it checked", async () => {
    const { fetchImpl } = fakeFetch([historyRoute]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, statuses: ["failure"] });

    const body = JSON.parse(result.content[0].text);
    expect(body.checked_runs).toBe(3);
    expect(body.matching_runs).toBe(1);
    expect(body.runs.map((item: { id: string }) => item.id)).toEqual([failedRunId]);
  });

  it("returns at most the asked number of runs, newest first", async () => {
    const { fetchImpl } = fakeFetch([historyRoute]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, limit: 2 });

    const body = JSON.parse(result.content[0].text);
    expect(body.matching_runs).toBe(3);
    expect(body.runs.map((item: { id: string }) => item.id)).toEqual([failedRunId, okRunId]);
  });

  it("turns down a status the API does not have and a limit above what it keeps", () => {
    const schema = listAutomationRunsConfig.inputSchema;
    expect(schema.safeParse({ automation_id: automationId, statuses: ["failed"] }).success).toBe(
      false,
    );
    expect(schema.safeParse({ automation_id: automationId, limit: 101 }).success).toBe(false);
    expect(schema.safeParse({ automation_id: "nope" }).success).toBe(false);
  });

  it("returns isError for an automation that is not the user's", async () => {
    const { fetchImpl } = fakeFetch([
      { ...historyRoute, status: 404, response: { error: { type: "not_found" } } },
    ]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
  });
});

const runRoute = {
  method: "GET",
  path: `/automations/${automationId}/history/${failedRunId}`,
  response: run(failedRunId, "failure", {
    ...failure,
    trigger: { id: triggerId, type: "contract_signed", name: null, config: {} },
    action_history: [
      {
        id: "b0000000-0000-4000-8000-000000000001",
        status: "success",
        action_output: { sent: true },
        execution_details: {
          url: "https://hooks.example.com/in",
          fields: [["deal", "42"]],
          additional_headers: [["authorization", "Bearer secret"]],
        },
        action: { id: firstActionId, type: "webhook_action", action_order: 0, name: "Tell sales" },
      },
      {
        id: "b0000000-0000-4000-8000-000000000002",
        status: "failure",
        action_output: {},
        execution_details: {},
        action: { id: newActionId, type: "hubspot_update_deal", action_order: 1, name: null },
      },
    ],
  }),
};

describe("getAutomationRunHandler", () => {
  it("returns the run step by step with the failing action and links, and no run data", async () => {
    const { fetchImpl } = fakeFetch([runRoute]);
    const handler = getAutomationRunHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, run_id: failedRunId });

    expect(JSON.parse(result.content[0].text)).toEqual({
      id: failedRunId,
      automation_id: automationId,
      status: "failure",
      error_type: "integration_auth_failure",
      error_details: { message: "HubSpot account is not connected" },
      started_at: "2026-12-10T08:00:00.000000Z",
      updated_at: "2026-12-10T08:00:02.000000Z",
      url: `https://app.test/automations-hub#automation-history=${automationId}&automation-history-entry=${failedRunId}`,
      automation_url: `https://app.test/automations-hub#automation-builder=${automationId}`,
      trigger: { id: triggerId, type: "contract_signed" },
      actions: [
        {
          id: firstActionId,
          type: "webhook_action",
          name: "Tell sales",
          position: 0,
          status: "success",
        },
        {
          id: newActionId,
          type: "hubspot_update_deal",
          position: 1,
          status: "failure",
        },
      ],
    });
    expect(result.content[0].text).not.toContain("secret");
  });

  it("adds the trigger's input, the outputs and the execution details when asked for data", async () => {
    const { fetchImpl } = fakeFetch([runRoute]);
    const handler = getAutomationRunHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      run_id: failedRunId,
      include_data: true,
    });

    const body = JSON.parse(result.content[0].text);
    expect(body.trigger.input).toEqual({ document_id: "doc-1" });
    expect(body.trigger.output).toEqual({ document: { id: "doc-1" } });
    expect(body.trigger.execution_details).toEqual({ payload: { secret: "from the caller" } });
    expect(body.actions[0].output).toEqual({ sent: true });
    expect(body.actions[0].execution_details.additional_headers).toEqual([
      ["authorization", "Bearer secret"],
    ]);
    expect(body.actions[1]).not.toHaveProperty("output");
    expect(body.actions[1]).not.toHaveProperty("execution_details");
  });

  it("returns isError for a run that does not exist", async () => {
    const { fetchImpl } = fakeFetch([
      { ...runRoute, status: 404, response: { error: { type: "not_found" } } },
    ]);
    const handler = getAutomationRunHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, run_id: failedRunId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
  });
});
