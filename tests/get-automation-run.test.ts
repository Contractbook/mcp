import { describe, expect, it } from "vitest";

import { getAutomationRunHandler } from "../src/tools/get-automation-run.js";
import {
  automationId,
  firstActionId,
  newActionId,
  triggerId,
} from "./helpers/automation-fixtures.js";
import { failedRunId, failure, run, runUrl } from "./helpers/automation-run-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const path = `/automations/${automationId}/history/${failedRunId}`;
const trigger = { id: triggerId, type: "contract_signed", name: null, config: {} };

const runRoute = {
  method: "GET",
  path,
  response: run(failedRunId, "failure", {
    ...failure,
    trigger,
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
        action: {
          id: firstActionId,
          type: "webhook_action",
          action_order: 1,
          name: "Tell sales",
          config: { url: "https://hooks.example.com/in" },
        },
      },
      {
        id: "b0000000-0000-4000-8000-000000000002",
        status: "failure",
        action_output: {},
        execution_details: {},
        action: { id: newActionId, type: "hubspot_update_deal", action_order: 2, name: null },
      },
    ],
  }),
};

async function call(route: typeof runRoute, args: Record<string, unknown> = {}) {
  const { fetchImpl } = fakeFetch([route]);
  const handler = getAutomationRunHandler(makeClient(fetchImpl), appUrl);
  return handler({ automation_id: automationId, run_id: failedRunId, ...args });
}

describe("getAutomationRunHandler", () => {
  it("returns the run step by step with the failing action and links, and no run data", async () => {
    const result = await call(runRoute);

    expect(JSON.parse(result.content[0].text)).toEqual({
      id: failedRunId,
      automation_id: automationId,
      status: "failure",
      error_type: "integration_auth_failure",
      error_details: { message: "HubSpot account is not connected" },
      started_at: "2026-12-10T08:00:00.000000Z",
      updated_at: "2026-12-10T08:00:02.000000Z",
      url: runUrl(failedRunId),
      automation_url: `https://app.test/automations-hub#automation-builder=${automationId}`,
      trigger: { id: triggerId, type: "contract_signed" },
      actions: [
        { id: firstActionId, type: "webhook_action", name: "Tell sales", status: "success" },
        { id: newActionId, type: "hubspot_update_deal", status: "failure" },
      ],
    });
    expect(result.content[0].text).not.toContain("secret");
    expect(result.content[0].text).not.toContain("hooks.example.com");
  });

  it("adds the trigger's input, the outputs and the execution details when asked for data", async () => {
    const result = await call(runRoute, { include_data: true });

    const body = JSON.parse(result.content[0].text);
    expect(body.trigger.input).toEqual({ document_id: "doc-1" });
    expect(body.trigger.output).toEqual({ document: { id: "doc-1" } });
    expect(body.trigger.execution_details).toEqual({ payload: { secret: "from the caller" } });
    expect(body.actions[0].output).toEqual({ sent: true });
    expect(body.actions[1]).not.toHaveProperty("output");
    expect(body.actions[1]).not.toHaveProperty("execution_details");
  });

  it("hides the values of the headers a webhook action sent", async () => {
    const result = await call(runRoute, { include_data: true });

    const body = JSON.parse(result.content[0].text);
    expect(body.actions[0].execution_details).toEqual({
      url: "https://hooks.example.com/in",
      fields: [["deal", "42"]],
      additional_headers: [["authorization", "[hidden]"]],
    });
    expect(result.content[0].text).not.toContain("Bearer secret");
  });

  it("returns a run whose trigger failed, with no error details and no action that failed", async () => {
    const result = await call({
      ...runRoute,
      response: run(failedRunId, "failure", {
        error_type: "unexpected_error",
        error_details: null,
        trigger,
        action_history: [
          {
            id: "b0000000-0000-4000-8000-000000000003",
            status: "not_started",
            action_output: {},
            execution_details: {},
            action: { id: firstActionId, type: "share_document", action_order: 1, name: null },
          },
        ],
      }),
    });

    const body = JSON.parse(result.content[0].text);
    expect(body.error_type).toBe("unexpected_error");
    expect(body).not.toHaveProperty("error_details");
    expect(body.actions).toEqual([
      { id: firstActionId, type: "share_document", status: "not_started" },
    ]);
  });

  it("returns isError for a run that does not exist", async () => {
    const result = await call({ ...runRoute, status: 404, response: {} } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
  });
});
