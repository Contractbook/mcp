import { describe, expect, it } from "vitest";

import {
  getAutomationRunConfig,
  getAutomationRunHandler,
} from "../src/tools/get-automation-run.js";
import {
  automationId,
  firstActionId,
  newActionId,
  resolverId,
  triggerId,
} from "./helpers/automation-fixtures.js";
import { failedRunId, failure, run, runUrl } from "./helpers/automation-run-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const path = `/automations/${automationId}/history/${failedRunId}`;
const trigger = { id: triggerId, type: "contract_signed", name: null, config: {} };
const webhookUrl = "https://hooks.example.com/services/T0/B0/url-secret?token=query-secret";
const stepIds = [triggerId, firstActionId, newActionId];

function webhookStep(url: string) {
  return {
    id: "b0000000-0000-4000-8000-000000000001",
    status: "success",
    action_output: {},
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
    for (const stepId of stepIds) {
      expect(result.content[0].text).not.toContain(stepId);
    }
    expect(result.content[0].text).not.toContain("secret");
    expect(result.content[0].text).not.toContain("hooks.example.com");
  });

  it("adds the trigger's input, the outputs and the execution details when asked for data", async () => {
    const result = await call(runRoute, { include_data: true });

    const body = JSON.parse(result.content[0].text);
    expect(body.trigger.input).toEqual({ contract_id: "doc-1" });
    expect(body.trigger.output).toEqual({
      "{{ trigger:document:id }}": "doc-1",
      "{{ trigger:document:title }}": "Lease",
    });
    expect(body.trigger.execution_details).toEqual({ signature_level: "final" });
    expect(body.actions[0]).not.toHaveProperty("output");
    expect(body.actions[1]).not.toHaveProperty("output");
    expect(body.actions[1]).not.toHaveProperty("execution_details");
    for (const stepId of stepIds) {
      expect(result.content[0].text).not.toContain(stepId);
    }
  });

  it("names each step by its place in the run where the run's data names it by id", async () => {
    // A condition reads a field that was removed from the template of the draft action 1 made.
    const price = `{{ ${firstActionId}:document:Price }}`;
    const missingPrice = {
      error_type: "invalid_config",
      error_details: {
        message: "The variable document:Price is no longer available",
        details: price,
      },
      action_history: [
        {
          id: "b0000000-0000-4000-8000-000000000006",
          status: "success",
          action_output: {
            [`{{ ${firstActionId}:document:id }}`]: "doc-2",
            [`{{ ${firstActionId}:document:title }}`]: "Lease",
            [`${firstActionId}:document.party`]: [{ email: "ola@example.com" }],
          },
          execution_details: {},
          action: { id: firstActionId, type: "create_draft", action_order: 1, name: null },
        },
        {
          id: "b0000000-0000-4000-8000-000000000007",
          status: "failure",
          action_output: {},
          execution_details: {},
          action: { id: newActionId, type: "only_continue_if", action_order: 2, name: null },
        },
      ],
    };

    const plain = await call(runWith(missingPrice));
    const withData = await call(runWith(missingPrice), { include_data: true });

    expect(JSON.parse(plain.content[0].text).error_details).toEqual({
      message: "The variable document:Price is no longer available",
      details: "{{ action 1:document:Price }}",
    });
    const body = JSON.parse(withData.content[0].text);
    expect(body.trigger.output).toHaveProperty(["{{ trigger:document:id }}"], "doc-1");
    expect(body.actions[0].output).toEqual({
      "{{ action 1:document:id }}": "doc-2",
      "{{ action 1:document:title }}": "Lease",
      "action 1:document.party": [{ email: "ola@example.com" }],
    });
    for (const text of [plain.content[0].text, withData.content[0].text]) {
      for (const stepId of stepIds) {
        expect(text).not.toContain(stepId);
      }
    }
  });

  it("writes step for a step id the run does not define and keeps a list item's resolver", async () => {
    const otherStepId = "d0000000-0000-4000-8000-000000000009";
    const details = [
      `{{ list_item:${resolverId}:${triggerId.toUpperCase()}:document.party:email }}`,
      `{{ ${otherStepId}:document:Price }}`,
    ].join(" and ");
    const result = await call(
      runWith({ error_type: "invalid_config", error_details: { message: "missing", details } }),
    );

    expect(JSON.parse(result.content[0].text).error_details.details).toBe(
      `{{ list_item:${resolverId}:trigger:document.party:email }} and {{ step:document:Price }}`,
    );
    expect(result.content[0].text).not.toContain(otherStepId);
  });

  it("relabels a long run of unclosed placeholders quickly", async () => {
    const otherStepId = "d0000000-0000-4000-8000-000000000009";
    // About 900 KB: the full placeholder pattern took seconds on a few hundred KB of this.
    const details = `{{ ${otherStepId}:a:b `.repeat(20_000);
    const started = performance.now();
    const result = await call(
      runWith({ error_type: "invalid_config", error_details: { message: "missing", details } }),
    );

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(result.content[0].text).toContain("{{ step:a:b ");
    expect(result.content[0].text).not.toContain(otherStepId);
  });

  it("returns a run whose trigger received deeply nested data", async () => {
    let received: Record<string, unknown> = { [triggerId]: "deepest" };
    for (let level = 0; level < 3_000; level++) {
      received = { nested: received };
    }
    // A webhook trigger stores what it received as both its input and its execution details.
    const route = runWith({ trigger_input: received, trigger_execution_details: received });

    const summary = JSON.parse((await call(route)).content[0].text);
    expect(summary.status).toBe("failure");
    expect(summary.trigger.input).toBeUndefined();

    const withData = (await call(route, { include_data: true })).content[0].text;
    expect(JSON.parse(withData).status).toBe("failure");
    expect(JSON.parse(withData).trigger.execution_details).toBeUndefined();
    expect(withData).toContain("[nested too deep to show]");
  });

  it("does not let a crafted resolver hide a step id behind it", async () => {
    const otherStepId = "d0000000-0000-4000-8000-000000000009";
    const details = `{{ list_item:x{{ list_item:${resolverId}:${otherStepId}:document:Price }}`;
    const result = await call(
      runWith({ error_type: "invalid_config", error_details: { message: "missing", details } }),
    );

    expect(JSON.parse(result.content[0].text).error_details.details).toBe(
      `{{ list_item:x{{ list_item:${resolverId}:step:document:Price }}`,
    );
  });

  it("relabels a step id that sits where a long error is cut", async () => {
    const otherStepId = "d0000000-0000-4000-8000-000000000009";
    // The cut keeps the first 20,000 characters, so it falls right after the step id.
    const details = `${"x".repeat(20_000 - "{{ ".length - otherStepId.length)}{{ ${otherStepId}:document:Price }}`;
    const result = await call(
      runWith({ error_type: "invalid_config", error_details: { message: "missing", details } }),
    );

    expect(result.content[0].text).not.toContain(otherStepId);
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

  it("hides the id in the URL that starts a webhook trigger and returns what it received once", async () => {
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
    expect(body.trigger).not.toHaveProperty("execution_details");
    expect(result.content[0].text).not.toContain(received.webhook_id);
    expect(result.content[0].text.split("ola@example.com")).toHaveLength(2);
  });

  it("returns the execution details of other actions, such as unmet conditions, naming their steps", async () => {
    const condition = {
      variable_type: "text",
      operator: "is_equal_to",
      arguments: ["NDA"],
      resolved_variable: "Lease",
      resolved_arguments: ["NDA"],
    };
    const unmet = {
      unmet_conditions: [
        { variable_placeholder: `{{ ${triggerId}:document:title }}`, ...condition },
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
      execution_details: {
        unmet_conditions: [{ variable_placeholder: "{{ trigger:document:title }}", ...condition }],
      },
    });
    expect(body.actions[1]).toEqual({ type: "share_document", status: "skipped" });
  });

  it("returns a value of an error of up to 20000 characters in full", async () => {
    const message = `HTTP Status 500, Response: ${"x".repeat(20_000 - 27)}`;
    const result = await call(
      runWith({ error_type: "integration_bad_request", error_details: { message } }),
    );

    expect(message).toHaveLength(20_000);
    expect(JSON.parse(result.content[0].text).error_details).toEqual({ message });
  });

  it("cuts a longer value of an error and says how long it was", async () => {
    const message = `HTTP Status 502, Response: <html>${"x".repeat(20_001 - 40)}</html>`;
    const result = await call(
      runWith({ error_type: "integration_bad_request", error_details: { message } }),
    );

    expect(message).toHaveLength(20_001);
    const cut = JSON.parse(result.content[0].text).error_details.message;
    expect(cut).toBe(`${message.slice(0, 20_000)}… (20001 characters in total)`);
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
