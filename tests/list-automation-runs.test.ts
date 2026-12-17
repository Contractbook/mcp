import { describe, expect, it } from "vitest";

import {
  listAutomationRunsConfig,
  listAutomationRunsHandler,
} from "../src/tools/list-automation-runs.js";
import { automationId, firstActionId, resolverId } from "./helpers/automation-fixtures.js";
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
    expect(result.content[0].text).not.toContain("Lease");
    expect(result.content[0].text).not.toContain("signature_level");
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
    expect(body.older_runs_exist).toBe(false);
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

  it("cuts a run's error to 300 characters of JSON and says how long it was", async () => {
    const message = `HTTP Status 500, Response: ${"x".repeat(6000)}`;
    const body = await call(
      history([
        run(failedRunId, "failure", {
          error_type: "integration_bad_request",
          error_details: { message },
        }),
        run(okRunId, "failure", { error_type: "unexpected_error", error_details: null }),
      ]),
    );

    const details = body.runs[0].error_details;
    const suffix = `… (${message.length} characters in total)`;
    const kept = 300 - JSON.stringify({ message: suffix }).length;
    expect(details).toEqual({ message: `${message.slice(0, kept)}${suffix}` });
    expect(JSON.stringify(details)).toHaveLength(300);
    expect(body.runs[1].error_type).toBe("unexpected_error");
    expect(body.runs[1]).not.toHaveProperty("error_details");
  });

  it("returns an error of up to 300 characters of JSON whole", async () => {
    const padding = 300 - JSON.stringify({ message: "", code: 500 }).length;
    const fits = { message: "y".repeat(padding), code: 500 };
    const overBy1 = { message: "y".repeat(padding + 1), code: 500 };
    const body = await call(
      history([
        run(failedRunId, "failure", { error_type: "integration_bad_request", error_details: fits }),
        run(okRunId, "failure", { error_type: "integration_bad_request", error_details: overBy1 }),
      ]),
    );

    expect(JSON.stringify(fits)).toHaveLength(300);
    expect(body.runs[0].error_details).toEqual(fits);
    expect(body.runs[1].error_details.message).toMatch(
      new RegExp(`… \\(${padding + 1} characters in total\\)$`),
    );
    expect(body.runs[1].error_details.code).toBe(500);
    expect(JSON.stringify(body.runs[1].error_details).length).toBeLessThanOrEqual(300);
  });

  it("counts escaped characters and every value of an error against one budget", async () => {
    const response = { body: '"'.repeat(5000) };
    const details = `{{ ${firstActionId}:document:Price }}`;
    const body = await call(
      history(
        Array.from({ length: 100 }, (_, index) =>
          run(manyRunId(index), "failure", {
            error_type: "integration_bad_request",
            error_details: {
              message: `HTTP Status 500, Response: ${JSON.stringify(response)}`,
              response,
              details,
            },
          }),
        ),
      ),
      { limit: 100 },
    );

    expect(body.runs).toHaveLength(100);
    for (const listed of body.runs) {
      const length = JSON.stringify(listed.error_details).length;
      expect(length).toBeLessThanOrEqual(300);
      expect(length).toBeGreaterThan(250);
      expect(listed.error_details.details).toBe("{{ step:document:Price }}");
    }
  });

  it("writes step for a step's id in an error, as the list does not show a run's steps", async () => {
    const message = "The variable document.party:email is no longer available";
    const details = `{{ list_item:${resolverId}:${firstActionId}:document.party:email }}`;
    const { fetchImpl } = fakeFetch([
      history([
        run(failedRunId, "failure", {
          error_type: "invalid_config",
          error_details: { message, details },
        }),
      ]),
    ]);
    const handler = listAutomationRunsHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId });

    expect(JSON.parse(result.content[0].text).runs[0].error_details).toEqual({
      message,
      details: `{{ list_item:${resolverId}:step:document.party:email }}`,
    });
    expect(result.content[0].text).not.toContain(firstActionId);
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
