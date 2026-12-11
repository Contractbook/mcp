import { describe, expect, it } from "vitest";

import { createAutomationConfig, createAutomationHandler } from "../src/tools/create-automation.js";
import { automationId, templateId, triggerId } from "./helpers/automation-fixtures.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";

const trigger = {
  type: "contract_signed",
  config: { document_level: "from_template", template_id: templateId },
};

describe("createAutomationConfig", () => {
  it("requires a name and a trigger", () => {
    expect(() => createAutomationConfig.inputSchema.parse({ name: "Signed NDAs" })).toThrow();
    expect(() => createAutomationConfig.inputSchema.parse({ trigger })).toThrow();
  });

  it("rejects an action type as the trigger", () => {
    expect(() =>
      createAutomationConfig.inputSchema.parse({
        name: "Signed NDAs",
        trigger: { type: "send_for_signature", config: {} },
      }),
    ).toThrow();
  });
});

describe("createAutomationHandler", () => {
  it("creates the automation, then its trigger, and returns the builder url", async () => {
    const { fetchImpl, requests } = fakeFetch([
      {
        method: "POST",
        path: "/automations",
        status: 201,
        response: { id: automationId, name: "Signed NDAs", published: false, actions: [] },
      },
      {
        method: "POST",
        path: `/automations/${automationId}/triggers`,
        status: 201,
        response: {
          id: triggerId,
          automation_id: automationId,
          type: "contract_signed",
          name: null,
          config: trigger.config,
        },
      },
    ]);
    const handler = createAutomationHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "Signed NDAs", trigger });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(requests[0].body as string)).toEqual({ name: "Signed NDAs" });
    expect(JSON.parse(requests[1].body as string)).toEqual(trigger);
    expect(requests[1].headers.authorization).toBe("Bearer test-key");
    expect(requests[0].headers["content-type"]).toBe("application/json");
    expect(requests[1].headers["content-type"]).toBe("application/json");

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.automation).toEqual({
      id: automationId,
      name: "Signed NDAs",
      published: false,
      url: `https://app.test/automations-hub#automation-builder=${automationId}`,
    });
    expect(parsed.trigger.id).toBe(triggerId);
    expect(parsed.trigger.config).toEqual(trigger.config);
    expect(parsed.trigger.variables).toContain(`{{ ${triggerId}:document.data_fields:`);
  });

  it("sends the generated webhook url as part of a webhook trigger", async () => {
    const { fetchImpl, requests } = fakeFetch([
      { method: "POST", path: "/automations", status: 201, response: { id: automationId } },
      {
        method: "POST",
        path: `/automations/${automationId}/triggers`,
        status: 201,
        response: { id: triggerId },
      },
    ]);
    const handler = createAutomationHandler(makeClient(fetchImpl), appUrl);

    await handler({
      name: "From CRM",
      trigger: { type: "webhook_trigger", config: { variables: [] }, name: "CRM webhook" },
    });

    const body = JSON.parse(requests[1].body as string);
    expect(body.name).toBe("CRM webhook");
    expect(body.config.url).toBe(
      `http://test/automations/webhooks/contractbook/${body.config.webhook_id}`,
    );
  });

  it("rejects an invalid trigger config before calling the API", async () => {
    const { fetchImpl, requests } = fakeFetch([]);
    const handler = createAutomationHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      name: "Signed NDAs",
      trigger: { type: "contract_signed", config: { document_level: "template" } },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid config for contract_signed");
    expect(result.content[0].text).toContain(
      'get_automation_step_types with types ["contract_signed"]',
    );
    expect(requests).toHaveLength(0);
  });

  it("removes the automation again when its trigger cannot be added", async () => {
    const { fetchImpl, unused } = fakeFetch([
      { method: "POST", path: "/automations", status: 201, response: { id: automationId } },
      {
        method: "POST",
        path: `/automations/${automationId}/triggers`,
        status: 500,
        response: { error: { type: "internal_error" } },
      },
      { method: "DELETE", path: `/automations/${automationId}`, status: 204, body: "" },
    ]);
    const handler = createAutomationHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "Signed NDAs", trigger });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 500");
    expect(result.content[0].text).not.toContain("left without a trigger");
    expect(unused).toHaveLength(0);
  });

  it("says so when the automation could not be removed after a failed trigger", async () => {
    const { fetchImpl } = fakeFetch([
      { method: "POST", path: "/automations", status: 201, response: { id: automationId } },
      {
        method: "POST",
        path: `/automations/${automationId}/triggers`,
        status: 500,
        response: { error: "boom" },
      },
      { method: "DELETE", path: `/automations/${automationId}`, status: 500, response: {} },
    ]);
    const handler = createAutomationHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "Signed NDAs", trigger });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(
      `automation ${automationId} was left without a trigger`,
    );
  });

  it("returns isError when the plan has no access to automations", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "POST",
        path: "/automations",
        status: 403,
        response: { error: { type: "forbidden", message: "automation_builder" } },
      },
    ]);
    const handler = createAutomationHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "Signed NDAs", trigger });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 403");
  });
});
