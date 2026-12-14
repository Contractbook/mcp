import { describe, expect, it } from "vitest";

import { listAutomationsHandler } from "../src/tools/list-automations.js";
import { automationId, firstActionId, triggerId } from "./helpers/automation-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const failingId = "5d1c2a44-7b0e-4f43-9a55-1f6b0c9d2e10";
const disconnectedId = "8e7f3b21-0c4d-4a6e-b1d2-3c5a7e9f0b20";

function automation(overrides: Record<string, unknown>) {
  return {
    id: automationId,
    name: "Store signed NDAs",
    published: true,
    unpublish_reason: null,
    total_runs: 12,
    last_execution_status: "success",
    inserted_at: "2026-11-02T09:00:00.000000Z",
    updated_at: "2026-12-01T10:00:00.000000Z",
    deleted_at: null,
    trigger: { id: triggerId, type: "contract_signed", name: null, config: {} },
    actions: [{ id: firstActionId, type: "send_email", action_order: 0, name: null, config: {} }],
    ...overrides,
  };
}

const route = {
  method: "GET",
  path: "/automations",
  response: {
    automations: [
      automation({}),
      automation({ id: failingId, name: "Sync deal", last_execution_status: "failure" }),
      automation({
        id: disconnectedId,
        name: "Post to Slack",
        published: false,
        unpublish_reason: "integration_disconnected",
      }),
      automation({ name: "Paused by hand", published: false, unpublish_reason: "manual" }),
      automation({ name: "Stopped by a condition", last_execution_status: "partial_success" }),
      automation({ name: "Never ran", total_runs: 0, last_execution_status: null }),
    ],
  },
};

describe("listAutomationsHandler", () => {
  it("lists every automation with its state, last run and links", async () => {
    const { fetchImpl, requests } = fakeFetch([route]);
    const handler = listAutomationsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({});

    expect(requests[0].headers.authorization).toBe("Bearer test-key");
    const body = JSON.parse(result.content[0].text);
    expect(body.total).toBe(6);
    expect(body.automations).toHaveLength(6);
    expect(body.automations[0]).toEqual({
      id: automationId,
      name: "Store signed NDAs",
      published: true,
      total_runs: 12,
      last_run_status: "success",
      trigger: "contract_signed",
      actions: [{ id: firstActionId, type: "send_email", position: 0 }],
      updated_at: "2026-12-01T10:00:00.000000Z",
      url: `https://app.test/automations-hub#automation-builder=${automationId}`,
      history_url: `https://app.test/automations-hub#automation-history=${automationId}`,
    });
    expect(body.automations[2].unpublish_reason).toBe("integration_disconnected");
    expect(body.automations[5]).not.toHaveProperty("last_run_status");
  });

  it("keeps only failed or automatically stopped automations when asked for problems", async () => {
    const { fetchImpl } = fakeFetch([route]);
    const handler = listAutomationsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ only_problems: true });

    const body = JSON.parse(result.content[0].text);
    expect(body.total).toBe(6);
    expect(body.automations.map((item: { id: string }) => item.id)).toEqual([
      failingId,
      disconnectedId,
    ]);
  });

  it("returns isError when the company has no access to automations", async () => {
    const { fetchImpl } = fakeFetch([
      { method: "GET", path: "/automations", status: 403, response: { error: {} } },
    ]);
    const handler = listAutomationsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 403");
  });
});
