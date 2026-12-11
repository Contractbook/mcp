import { describe, expect, it } from "vitest";

import { configureAutomationActionHandler } from "../src/tools/configure-automation-action.js";
import {
  action,
  automationId,
  documentIdPlaceholder,
  firstActionId,
  resolverId,
  triggerId,
  variablesResponse,
} from "./helpers/automation-fixtures.js";
import { type CapturedRequest, fakeFetch, type Route } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";

function getAutomation(current: Record<string, unknown>): Route {
  return {
    method: "GET",
    path: `/automations/${automationId}`,
    response: { id: automationId, published: false, actions: [action(firstActionId, 1, current)] },
  };
}

function routes(current: Record<string, unknown>, updated: Record<string, unknown>): Route[] {
  return [
    getAutomation(current),
    {
      method: "PATCH",
      path: `/automations/${automationId}/actions/${firstActionId}`,
      response: { actions: [action(firstActionId, 1, { ...current, ...updated })] },
    },
    {
      method: "GET",
      path: `/automations/${automationId}/variables/${firstActionId}`,
      response: variablesResponse,
    },
  ];
}

// The variables are requested alongside the automation, so the order of the calls is not fixed.
const anyOrder = { anyOrder: true };

function savedBody(requests: CapturedRequest[]) {
  const saved = requests.find((request) => request.method === "PATCH");
  return saved && JSON.parse(saved.body as string);
}

describe("configureAutomationActionHandler", () => {
  it("validates the config against the action's own type and saves it", async () => {
    const config = {
      document_id: documentIdPlaceholder,
      workspace_reference: `Signed - {{ ${triggerId}:document:title }}`,
      target_workspace_reference: null,
    };
    const { fetchImpl, requests, unused } = fakeFetch(
      routes({ type: "move_to_space" }, { config }),
      anyOrder,
    );
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config,
    });

    expect(result.isError).toBeUndefined();
    expect(savedBody(requests)).toEqual({ config });
    expect(requests.find((request) => request.method === "PATCH")?.headers["content-type"]).toBe(
      "application/json",
    );
    expect(unused).toHaveLength(0);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.action).toEqual({
      id: firstActionId,
      type: "move_to_space",
      position: 1,
      configured: true,
    });
    expect(parsed.available_variables).toBeUndefined();
    expect(parsed.unverified_placeholders).toBeUndefined();
    expect(parsed.url).toBe(`https://app.test/automations-hub#automation-builder=${automationId}`);
  });

  it("sends the name and list item resolvers when given", async () => {
    const config = {
      channel_or_user_id: "C024BE91L",
      message: `Signed by {{ list_item:${resolverId}:${triggerId}:document.party:name }}`,
    };
    const resolvers = {
      [resolverId]: { type: "all" as const, list_items_id: "document.party" },
    };
    const { fetchImpl, requests } = fakeFetch(
      routes({ type: "slack_send_message" }, { config, list_item_resolvers: resolvers }),
      anyOrder,
    );
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config,
      list_item_resolvers: resolvers,
      name: "Tell sales",
    });

    expect(savedBody(requests)).toEqual({
      name: "Tell sales",
      config,
      list_item_resolvers: resolvers,
    });
  });

  it("checks list placeholders against the action's stored resolvers when none are passed", async () => {
    const config = {
      channel_or_user_id: "C024BE91L",
      message: `Signed by {{ list_item:${resolverId}:${triggerId}:document.party:name }}`,
    };
    const stored = {
      type: "slack_send_message",
      list_item_resolvers: { [resolverId]: { type: "all", list_items_id: "document.party" } },
    };
    const { fetchImpl } = fakeFetch(routes(stored, { config }), anyOrder);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config,
    });

    expect(result.isError).toBeUndefined();
  });

  it("flags placeholders Contractbook does not report for the action", async () => {
    const unknown = "{{ 11111111-2222-4333-8444-555555555555:document:id }}";
    const config = { document_id: unknown };
    const { fetchImpl } = fakeFetch(routes({}, { config }), anyOrder);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config,
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.unverified_placeholders).toEqual([unknown]);
    expect(parsed.available_variables.steps[0].step_id).toBe(triggerId);
  });

  it("does not load the variables for a config without placeholders", async () => {
    const config = { url: "https://example.com/hook", method: "post", fields: [], headers: [] };
    const [getCurrent, save] = routes({ type: "webhook_action" }, { config });
    const { fetchImpl, requests } = fakeFetch([getCurrent, save]);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config,
    });

    expect(result.isError).toBeUndefined();
    expect(requests.map((request) => request.method)).toEqual(["GET", "PATCH"]);
    // A failed load is reported here, so this is what shows an attempt was made.
    expect(JSON.parse(result.content[0].text).available_variables).toBeUndefined();
  });

  it("accepts a resolver that picks a list item by one of its fields", async () => {
    const config = {
      channel_or_user_id: "C024BE91L",
      message: `Sent to {{ list_item:${resolverId}:${triggerId}:document.party:email }}`,
    };
    const resolvers = {
      [resolverId]: {
        type: "custom" as const,
        list_items_id: "document.party",
        filter_by: "name",
        variable_type: "text" as const,
        operator: "is_equal_to",
        arguments: ["Acme"],
      },
    };
    const { fetchImpl, requests } = fakeFetch(
      routes({ type: "slack_send_message" }, { config, list_item_resolvers: resolvers }),
      anyOrder,
    );
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config,
      list_item_resolvers: resolvers,
    });

    expect(result.isError).toBeUndefined();
    expect(savedBody(requests).list_item_resolvers).toEqual(resolvers);
    expect(JSON.parse(result.content[0].text).unverified_placeholders).toBeUndefined();
  });

  it("rejects a resolver that filters on a type list items cannot be compared as", async () => {
    const { fetchImpl, requests } = fakeFetch([]);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config: {},
      list_item_resolvers: {
        [resolverId]: {
          type: "custom",
          list_items_id: "document.party",
          filter_by: "type",
          variable_type: "select",
          operator: "is_equal_to",
          arguments: ["company"],
        },
      },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid list_item_resolvers");
    expect(requests).toHaveLength(0);
  });

  it("rejects malformed list item resolvers before calling the API", async () => {
    const { fetchImpl, requests } = fakeFetch([]);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config: {},
      list_item_resolvers: { "not-a-uuid": { type: "all", list_items_id: "document.party" } },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid list_item_resolvers");
    expect(requests).toHaveLength(0);
  });

  it("rejects a config that does not fit the action's type without saving", async () => {
    const [getCurrent, , getVariables] = routes({ type: "move_to_space" }, {});
    const { fetchImpl, requests } = fakeFetch([getCurrent, getVariables], anyOrder);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config: { document_id: documentIdPlaceholder },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid config for move_to_space");
    expect(savedBody(requests)).toBeUndefined();
  });

  it("returns isError for an action that is not part of the automation", async () => {
    const { fetchImpl } = fakeFetch([getAutomation({})]);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: "9a4d7b1e-88c1-4f0a-a2f4-2d6f1c7e5b02",
      config: {},
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("was not found in automation");
  });

  it("refuses action types the catalog does not cover", async () => {
    const { fetchImpl } = fakeFetch([getAutomation({ type: "create_draft_from_form" })]);
    const handler = configureAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      action_id: firstActionId,
      config: {},
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("create_draft_from_form cannot be configured");
  });
});
