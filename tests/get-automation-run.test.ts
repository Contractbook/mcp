import { describe, expect, it } from "vitest";

import {
  getAutomationRunConfig,
  getAutomationRunHandler,
} from "../src/tools/get-automation-run.js";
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
const webhookUrl = "https://hooks.example.com/services/T0/B0/url-secret?token=query-secret";

function webhookStep(url: string) {
  return {
    id: "b0000000-0000-4000-8000-000000000001",
    status: "success",
    action_output: { sent: true },
    execution_details: {
      url,
      fields: { deal: "42" },
      additional_headers: [
        ["content-type", "application/json"],
        ["authorization", "Bearer header-secret"],
      ],
    },
    action: {
      id: firstActionId,
      type: "webhook_action",
      action_order: 1,
      name: "Tell sales",
      config: { url },
    },
  };
}

const runRoute = {
  method: "GET",
  path,
  response: run(failedRunId, "failure", {
    ...failure,
    trigger,
    action_history: [
      webhookStep(webhookUrl),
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

function runWith(extra: Record<string, unknown>, status = "failure") {
  return { ...runRoute, response: run(failedRunId, status, { trigger, ...extra }) };
}

describe("getAutomationRunConfig", () => {
  it("takes the automation's and the run's ids and turns down anything else as a run id", () => {
    const schema = getAutomationRunConfig.inputSchema;
    const input = (extra: Record<string, unknown>) =>
      schema.safeParse({ automation_id: automationId, run_id: failedRunId, ...extra }).success;

    expect(input({})).toBe(true);
    expect(input({ include_data: true })).toBe(true);
    expect(input({ run_id: "../../automations" })).toBe(false);
    expect(input({ run_id: "run-1" })).toBe(false);
    expect(input({ automation_id: "nope" })).toBe(false);
    expect(schema.safeParse({ automation_id: automationId }).success).toBe(false);
  });
});

describe("getAutomationRunHandler", () => {
  it("returns the run step by step with the failing action and links, and no ids or run data", async () => {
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
      trigger: { type: "contract_signed" },
      actions: [
        { type: "webhook_action", name: "Tell sales", status: "success" },
        { type: "hubspot_update_deal", status: "failure" },
      ],
    });
    for (const stepId of [firstActionId, newActionId, triggerId]) {
      expect(result.content[0].text).not.toContain(stepId);
    }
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
    expect(result.content[0].text).not.toContain(firstActionId);
  });

  it("keeps only the origin of a webhook action's URL and the names of its headers", async () => {
    const result = await call(runRoute, { include_data: true });

    const body = JSON.parse(result.content[0].text);
    expect(body.actions[0].execution_details).toEqual({
      url: "https://hooks.example.com",
      fields: { deal: "42" },
      additional_headers: [
        ["content-type", "[hidden]"],
        ["authorization", "[hidden]"],
      ],
    });
    for (const secret of ["url-secret", "query-secret", "header-secret", "/services/"]) {
      expect(result.content[0].text).not.toContain(secret);
    }
  });

  it("drops a URL's credentials and hides a URL without an origin", async () => {
    const origins = [];
    for (const url of ["https://user:password@hooks.example.com:8443/in", "mailto:a@b.c", "nope"]) {
      const result = await call(runWith({ action_history: [webhookStep(url)] }), {
        include_data: true,
      });
      origins.push(JSON.parse(result.content[0].text).actions[0].execution_details.url);
    }

    expect(origins).toEqual(["https://hooks.example.com:8443", "[hidden]", "[hidden]"]);
  });

  it("hides the id in the URL that starts a webhook trigger and keeps what it received", async () => {
    const received = {
      webhook_id: "e0000000-0000-4000-8000-0000000000aa",
      payload: { customer: { email: "ola@example.com" } },
      correlation_id: "e0000000-0000-4000-8000-0000000000bb",
    };
    const result = await call(
      runWith({
        trigger: { id: triggerId, type: "webhook_trigger", name: null, config: {} },
        trigger_input: received,
        trigger_execution_details: received,
        action_history: [],
      }),
      { include_data: true },
    );

    const body = JSON.parse(result.content[0].text);
    expect(body.trigger.input).toEqual({ ...received, webhook_id: "[hidden]" });
    expect(body.trigger.execution_details).toEqual({ ...received, webhook_id: "[hidden]" });
    expect(result.content[0].text).not.toContain(received.webhook_id);
  });

  it("returns the execution details of other actions as they are, such as unmet conditions", async () => {
    const unmet = {
      unmet_conditions: [
        {
          variable_placeholder: `{{ ${triggerId}:document:title }}`,
          variable_type: "text",
          operator: "is_equal_to",
          arguments: ["NDA"],
          resolved_variable: "Lease",
          resolved_arguments: ["NDA"],
        },
      ],
    };
    const result = await call(
      runWith(
        {
          action_history: [
            {
              id: "b0000000-0000-4000-8000-000000000004",
              status: "interrupt",
              action_output: {},
              execution_details: unmet,
              action: { id: firstActionId, type: "only_continue_if", action_order: 1, name: null },
            },
            {
              id: "b0000000-0000-4000-8000-000000000005",
              status: "skipped",
              action_output: {},
              execution_details: {},
              action: { id: newActionId, type: "share_document", action_order: 2, name: null },
            },
          ],
        },
        "skipped",
      ),
      { include_data: true },
    );

    const body = JSON.parse(result.content[0].text);
    expect(body.actions[0]).toEqual({
      type: "only_continue_if",
      status: "interrupt",
      execution_details: unmet,
    });
    expect(body.actions[1]).toEqual({ type: "share_document", status: "skipped" });
  });

  it("returns an error in full that list_automation_runs shortens", async () => {
    const message = `HTTP Status 500, Response: ${"x".repeat(6000)}`;
    const result = await call(
      runWith({ error_type: "integration_bad_request", error_details: { message } }),
    );

    expect(JSON.parse(result.content[0].text).error_details).toEqual({ message });
  });

  it("cuts a very long error and says how long it was", async () => {
    const message = `HTTP Status 502, Response: <html>${"x".repeat(30_000)}</html>`;
    const result = await call(
      runWith({ error_type: "integration_bad_request", error_details: { message } }),
    );

    const cut = JSON.parse(result.content[0].text).error_details.message;
    expect(cut).toBe(`${message.slice(0, 20_000)}… (${message.length} characters in total)`);
  });

  it("returns a run whose trigger failed, with no error details and no action that failed", async () => {
    const result = await call(
      runWith({
        error_type: "unexpected_error",
        error_details: null,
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
    );

    const body = JSON.parse(result.content[0].text);
    expect(body.error_type).toBe("unexpected_error");
    expect(body).not.toHaveProperty("error_details");
    expect(body.actions).toEqual([{ type: "share_document", status: "not_started" }]);
  });

  it("returns isError for a run that does not exist", async () => {
    const result = await call({ ...runRoute, status: 404, response: {} } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
  });
});
