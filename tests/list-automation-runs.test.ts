import { describe, expect, it } from "vitest";

import {
  listAutomationRunsConfig,
  listAutomationRunsHandler,
} from "../src/tools/list-automation-runs.js";
import { automationId } from "./helpers/automation-fixtures.js";
import {
  failedRunId,
  failure,
  okRunId,
  run,
  runUrl,
  skippedRunId,
} from "./helpers/automation-run-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const path = `/automations/${automationId}/history`;

function history(runs: unknown[]) {
  return { method: "GET", path, response: { automation_history: runs } };
}

const threeRuns = history([
  run(failedRunId, "failure", failure),
  run(okRunId, "success"),
  run(skippedRunId, "skipped"),
]);

const manyRunId = (index: number) => `c0000000-0000-4000-8000-${String(index).padStart(12, "0")}`;

function manyRuns(count: number) {
  return history(
    Array.from({ length: count }, (_, index) =>
      run(manyRunId(index), index % 10 === 0 ? "failure" : "success"),
    ),
  );
}

async function call(route: ReturnType<typeof history>, args: Record<string, unknown> = {}) {
  const { fetchImpl } = fakeFetch([route]);
  const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);
  const result = await handler({ automation_id: automationId, ...args });
  return JSON.parse(result.content[0].text);
}

describe("listAutomationRunsHandler", () => {
  it("lists the runs in the API's order with their errors, counts and links", async () => {
    const body = await call(threeRuns);

    expect(body).toMatchObject({
      automation_id: automationId,
      automation_url: `https://app.test/automations-hub#automation-builder=${automationId}`,
      history_url: `https://app.test/automations-hub#automation-history=${automationId}`,
      checked_runs: 3,
      older_runs_exist: false,
      status_counts: { failure: 1, success: 1, skipped: 1 },
      matching_runs: 3,
    });
    expect(body.runs).toEqual([
      {
        id: failedRunId,
        status: "failure",
        error_type: "integration_auth_failure",
        error_details: { message: "HubSpot account is not connected" },
        started_at: "2026-12-10T08:00:00.000000Z",
        updated_at: "2026-12-10T08:00:02.000000Z",
        url: runUrl(failedRunId),
      },
      {
        id: okRunId,
        status: "success",
        started_at: "2026-12-10T08:00:00.000000Z",
        updated_at: "2026-12-10T08:00:02.000000Z",
        url: runUrl(okRunId),
      },
      {
        id: skippedRunId,
        status: "skipped",
        started_at: "2026-12-10T08:00:00.000000Z",
        updated_at: "2026-12-10T08:00:02.000000Z",
        url: runUrl(skippedRunId),
      },
    ]);
  });

  it("leaves the trigger's payload out of the list", async () => {
    const { fetchImpl } = fakeFetch([threeRuns]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId });

    expect(result.content[0].text).not.toContain("doc-1");
    expect(result.content[0].text).not.toContain("secret");
  });

  it("filters by status and still counts every run it checked", async () => {
    const body = await call(threeRuns, { statuses: ["failure", "skipped"] });

    expect(body.checked_runs).toBe(3);
    expect(body.status_counts).toEqual({ failure: 1, success: 1, skipped: 1 });
    expect(body.matching_runs).toBe(2);
    expect(body.runs.map((item: { id: string }) => item.id)).toEqual([failedRunId, skippedRunId]);
  });

  it("returns 20 runs unless asked for another number", async () => {
    const body = await call(manyRuns(30));

    expect(body.checked_runs).toBe(30);
    expect(body.matching_runs).toBe(30);
    expect(body.runs).toHaveLength(20);
    expect(body.runs[0].id).toBe(manyRunId(0));
  });

  it("applies the limit after the status filter", async () => {
    const body = await call(manyRuns(30), { statuses: ["failure"], limit: 2 });

    expect(body.matching_runs).toBe(3);
    expect(body.runs.map((item: { id: string }) => item.id)).toEqual([manyRunId(0), manyRunId(10)]);
  });

  it("says when the API served as many runs as it keeps available, also under a filter", async () => {
    const body = await call(manyRuns(100), { statuses: ["failure"], limit: 1 });

    expect(body.checked_runs).toBe(100);
    expect(body.matching_runs).toBe(10);
    expect(body.older_runs_exist).toBe(true);
  });

  it("shortens a long error, says how long it was and leaves out one the API does not explain", async () => {
    const message = `HTTP Status 500, Response: ${"x".repeat(6000)}`;
    const response = { body: "z".repeat(600) };
    const exact = "y".repeat(500);
    const body = await call(
      history([
        run(failedRunId, "failure", {
          error_type: "integration_bad_request",
          error_details: { message, response, exact, code: 500 },
        }),
        run(okRunId, "failure", { error_type: "unexpected_error", error_details: null }),
      ]),
    );

    const details = body.runs[0].error_details;
    expect(details.message).toBe(
      `${message.slice(0, 500)}… (${message.length} characters in total)`,
    );
    const responseText = JSON.stringify(response);
    expect(details.response).toBe(
      `${responseText.slice(0, 500)}… (${responseText.length} characters in total)`,
    );
    expect(details.exact).toBe(exact);
    expect(details.code).toBe(500);
    expect(body.runs[1].error_type).toBe("unexpected_error");
    expect(body.runs[1]).not.toHaveProperty("error_details");
  });

  it("returns isError for an automation that is not the user's", async () => {
    const { fetchImpl } = fakeFetch([{ method: "GET", path, status: 404, response: {} }]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
  });
});

describe("listAutomationRunsConfig", () => {
  it("accepts the API's statuses and turns down others and a limit above what it keeps", () => {
    const schema = listAutomationRunsConfig.inputSchema;
    const input = (extra: Record<string, unknown>) =>
      schema.safeParse({ automation_id: automationId, ...extra }).success;

    expect(input({})).toBe(true);
    expect(
      input({
        statuses: [
          "started",
          "success",
          "partial_success",
          "failure",
          "skipped",
          "execution_threshold_exceeded",
        ],
        limit: 100,
      }),
    ).toBe(true);
    expect(input({ statuses: ["failed"] })).toBe(false);
    expect(input({ statuses: [] })).toBe(false);
    expect(input({ limit: 101 })).toBe(false);
    expect(schema.safeParse({ automation_id: "nope" }).success).toBe(false);
  });
});
