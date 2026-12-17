import { describe, expect, it } from "vitest";

import { listAutomationsHandler } from "../src/tools/list-automations.js";
import { automationId, firstActionId, triggerId } from "./helpers/automation-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const id = (suffix: number) => `5d1c2a44-7b0e-4f43-9a55-0000000000${suffix}`;
const failingId = id(10);
const tooOftenId = id(11);
const disconnectedId = id(12);
const circuitBreakerId = id(13);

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
    actions: [
      { id: firstActionId, type: "share_document", action_order: 1, name: null, config: {} },
    ],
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
        id: tooOftenId,
        name: "Loops",
        last_execution_status: "execution_threshold_exceeded",
      }),
      automation({
        id: disconnectedId,
        name: "Post to Slack",
        published: false,
        unpublish_reason: "integration_disconnected",
      }),
      automation({
        id: circuitBreakerId,
        name: "Turned off by Contractbook",
        published: false,
        unpublish_reason: "circuit_breaker",
      }),
      automation({ id: id(20), name: "Paused", published: false, unpublish_reason: "manual" }),
      automation({ id: id(21), name: "Stopped", last_execution_status: "partial_success" }),
      automation({ id: id(22), name: "Skipped", last_execution_status: "skipped" }),
      automation({ id: id(23), name: "Running", last_execution_status: "started" }),
      automation({ id: id(24), name: "Never ran", total_runs: 0, last_execution_status: null }),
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
    expect(body.total).toBe(10);
    expect(body.automations).toHaveLength(10);
    expect(body.automations[0]).toEqual({
      id: automationId,
      name: "Store signed NDAs",
      published: true,
      total_runs: 12,
      last_run_status: "success",
      trigger: "contract_signed",
      actions: ["share_document"],
      url: `https://app.test/automations-hub#automation-builder=${automationId}`,
      history_url: `https://app.test/automations-hub#automation-history=${automationId}`,
    });
    expect(body.automations[3].unpublish_reason).toBe("integration_disconnected");
    expect(body.automations[9]).not.toHaveProperty("last_run_status");
  });

  it("does not hand out step configs or action ids", async () => {
    const { fetchImpl } = fakeFetch([route]);
    const handler = listAutomationsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({});

    expect(result.content[0].text).not.toContain(firstActionId);
    expect(result.content[0].text).not.toContain("config");
  });

  it("keeps only failed or automatically stopped automations when asked for problems", async () => {
    const { fetchImpl } = fakeFetch([route]);
    const handler = listAutomationsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ only_problems: true });

    const body = JSON.parse(result.content[0].text);
    expect(body.total).toBe(10);
    expect(body.automations.map((item: { id: string }) => item.id)).toEqual([
      failingId,
      tooOftenId,
      disconnectedId,
      circuitBreakerId,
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
