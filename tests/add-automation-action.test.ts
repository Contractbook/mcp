import { describe, expect, it } from "vitest";

import {
  addAutomationActionConfig,
  addAutomationActionHandler,
} from "../src/tools/add-automation-action.js";
import {
  action,
  automationId,
  documentIdPlaceholder,
  firstActionId,
  newActionId,
  resolverId,
  triggerId,
  variablesResponse,
} from "./helpers/automation-fixtures.js";
import { fakeFetch, type Route } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";

function routes(created: Record<string, unknown>, existing = [action(firstActionId, 1)]): Route[] {
  return [
    {
      method: "GET",
      path: `/automations/${automationId}`,
      response: { id: automationId, published: false, actions: existing },
    },
    {
      method: "POST",
      path: `/automations/${automationId}/actions`,
      status: 201,
      response: { actions: [...existing, action(newActionId, existing.length + 1, created)] },
    },
    {
      method: "GET",
      path: `/automations/${automationId}/variables/${newActionId}`,
      response: variablesResponse,
    },
  ];
}

describe("addAutomationActionConfig", () => {
  it("rejects a trigger type as the action", () => {
    expect(() =>
      addAutomationActionConfig.inputSchema.parse({
        automation_id: automationId,
        type: "contract_signed",
      }),
    ).toThrow();
  });
});

describe("addAutomationActionHandler", () => {
  it("adds an unconfigured action last and returns its schema and available variables", async () => {
    const { fetchImpl, requests } = fakeFetch(routes({ type: "share_document" }));
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, type: "share_document" });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(requests[1].body as string)).toEqual({
      type: "share_document",
      action_order: 2,
      config: {},
      list_item_resolvers: {},
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.action).toMatchObject({ id: newActionId, position: 2, configured: false });
    expect(parsed.config_schema.required).toEqual(["document_id", "collaborators", "message"]);
    expect(parsed.url).toBe(`https://app.test/automations-hub#automation-builder=${automationId}`);
    expect(parsed.available_variables).toEqual({
      usage: expect.stringContaining("{{ <step_id>:<group>:<field> }}"),
      example: documentIdPlaceholder,
      steps: [
        {
          step_id: triggerId,
          step: "trigger",
          type: "contract_signed",
          variables: {
            document: [
              { field: "id", type: "text" },
              { field: "title", type: "text" },
            ],
            "document.data_fields": [{ field: "Plan", type: "select", options: ["Basic", "Pro"] }],
          },
          lists: [
            {
              list: "document.party",
              fields: [
                { field: "email", type: "text" },
                { field: "name", type: "text" },
              ],
            },
          ],
          tables: [
            {
              source: `${triggerId}:_:line_items`,
              label: "Line items",
              fields: [{ field: "Name", type: "text", label: "Name" }],
            },
          ],
        },
      ],
    });
    // Nothing the caller sent is sent back.
    expect(parsed.action.config).toBeUndefined();
  });

  it("adds a configured action at the requested position", async () => {
    const config = { document_id: documentIdPlaceholder, autosign: true };
    const [getAutomation, createAction, getVariables] = routes({ config });
    // The API puts the new action where it was asked to and moves the others down.
    const { fetchImpl, requests } = fakeFetch([
      getAutomation,
      {
        ...createAction,
        response: { actions: [action(newActionId, 1, { config }), action(firstActionId, 2)] },
      },
      getVariables,
    ]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "send_for_signature",
      name: "Send it",
      config,
      position: 1,
    });

    expect(JSON.parse(requests[1].body as string)).toEqual({
      type: "send_for_signature",
      name: "Send it",
      action_order: 1,
      config,
      list_item_resolvers: {},
    });
    expect(requests[1].headers["content-type"]).toBe("application/json");
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.action).toEqual({
      id: newActionId,
      type: "send_for_signature",
      position: 1,
      configured: true,
    });
    expect(parsed.unverified_placeholders).toBeUndefined();
    expect(parsed.available_variables).toBeUndefined();
    expect(parsed.config_schema).toBeUndefined();
  });

  it("flags placeholders Contractbook does not report for the action", async () => {
    const unknown = `{{ ${triggerId}:document:titel }}`;
    const dataField = `{{ ${triggerId}:document.data_fields:Renewal date }}`;
    const config = {
      document_id: documentIdPlaceholder,
      data_fields: [{ name: "Summary", type: "text", value: `${unknown} renews on ${dataField}` }],
    };
    const { fetchImpl } = fakeFetch(routes({ type: "create_or_update_data_fields", config }));
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "create_or_update_data_fields",
      config,
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.action.configured).toBe(true);
    expect(parsed.unverified_placeholders).toEqual([unknown, dataField]);
    expect(
      parsed.available_variables.steps.map((step: { step_id: string }) => step.step_id),
    ).toEqual([triggerId]);
  });

  it.each([
    ["the form copied with its angle brackets", "{{ <step_id>:document:title }}"],
    ["no spaces inside the braces", `{{${triggerId}:document:title}}`],
    ["no group", `{{ ${triggerId}:title }}`],
    ["no closing braces", `{{ ${triggerId}:document:title`],
  ])("warns about text that looks like a placeholder but has %s", async (_, text) => {
    const config = { channel_or_user_id: "C024BE91L", message: `Signed: ${text}` };
    const [getAutomation, createAction] = routes({ type: "slack_send_message", config });
    const { fetchImpl } = fakeFetch([getAutomation, createAction]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "slack_send_message",
      config,
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.action.configured).toBe(true);
    expect(parsed.malformed_placeholders).toEqual([text]);
    expect(parsed.malformed_placeholders_note).toContain("literal text");
  });

  it("reports a malformed placeholder next to a well-formed one that checks out", async () => {
    const config = {
      channel_or_user_id: "C024BE91L",
      message: `{{ ${triggerId}:document:title }} by {{ owner }}`,
    };
    const { fetchImpl } = fakeFetch(routes({ type: "slack_send_message", config }));
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "slack_send_message",
      config,
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.malformed_placeholders).toEqual(["{{ owner }}"]);
    expect(parsed.unverified_placeholders).toBeUndefined();
  });

  it("flags a list placeholder that reads a field the list does not have", async () => {
    const typo = `{{ list_item:${resolverId}:${triggerId}:document.party:emial }}`;
    const config = { channel_or_user_id: "C024BE91L", message: `Signed by ${typo}` };
    const resolvers = { [resolverId]: { type: "all", list_items_id: "document.party" } };
    const { fetchImpl } = fakeFetch(
      routes({ type: "slack_send_message", config, list_item_resolvers: resolvers }),
    );
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "slack_send_message",
      config,
      list_item_resolvers: resolvers,
    });

    expect(JSON.parse(result.content[0].text).unverified_placeholders).toEqual([typo]);
  });

  it("accepts a list placeholder whose resolver and list exist", async () => {
    const email = `{{ list_item:${resolverId}:${triggerId}:document.party:email }}`;
    const config = {
      document_id: documentIdPlaceholder,
      collaborators: [{ email, role: "reviewer" }],
      message: "",
    };
    const resolvers = {
      [resolverId]: { type: "index" as const, list_items_id: "document.party", index: 1 },
    };
    const { fetchImpl, requests } = fakeFetch(
      routes({ type: "share_document", config, list_item_resolvers: resolvers }),
    );
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "share_document",
      config,
      list_item_resolvers: resolvers,
    });

    expect(JSON.parse(requests[1].body as string).list_item_resolvers).toEqual(resolvers);
    expect(JSON.parse(result.content[0].text).unverified_placeholders).toBeUndefined();
  });

  it("accepts any UUID-shaped resolver key, since the caller makes it up", async () => {
    const looseId = "11111111-2222-3333-4444-555555555555";
    const config = {
      channel_or_user_id: "C024BE91L",
      message: `Signed by {{ list_item:${looseId}:${triggerId}:document.party:name }}`,
    };
    const resolvers = { [looseId]: { type: "index", list_items_id: "document.party", index: 1 } };
    const { fetchImpl, requests } = fakeFetch(
      routes({ type: "slack_send_message", config, list_item_resolvers: resolvers }),
    );
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "slack_send_message",
      config,
      list_item_resolvers: resolvers,
    });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(requests[1].body as string).list_item_resolvers).toEqual(resolvers);
  });

  it.each([
    [
      "an operator that does not fit its variable type",
      {
        type: "custom",
        list_items_id: "document.party",
        filter_by: "email",
        variable_type: "text",
        operator: "is_true",
        arguments: [],
      },
      "is_true cannot be used with a text variable",
    ],
    [
      "an unknown way of picking the item",
      { type: "first", list_items_id: "document.party" },
      "type",
    ],
    [
      "a position before the first item",
      { type: "index", list_items_id: "document.party", index: 0 },
      "index",
    ],
  ])(
    "rejects a list item resolver with %s before calling the API",
    async (_, resolver, message) => {
      const { fetchImpl, requests } = fakeFetch([]);
      const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

      const result = await handler({
        automation_id: automationId,
        type: "share_document",
        list_item_resolvers: { [resolverId]: resolver },
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Invalid list_item_resolvers");
      expect(result.content[0].text).toContain(message);
      expect(requests).toHaveLength(0);
    },
  );

  it("does not take an action someone else added meanwhile for the new one", async () => {
    const theirs = "5d1c7a90-3b7e-4c1d-8f52-6a0b9e4d2c04";
    const [getAutomation, createAction, getVariables] = routes({});
    const { fetchImpl } = fakeFetch([
      getAutomation,
      {
        ...createAction,
        response: {
          actions: [
            action(theirs, 1, { type: "create_reminder" }),
            action(firstActionId, 2),
            action(newActionId, 3, { type: "share_document" }),
          ],
        },
      },
      getVariables,
    ]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, type: "share_document" });

    expect(JSON.parse(result.content[0].text).action).toMatchObject({
      id: newActionId,
      type: "share_document",
      position: 3,
    });
  });

  it("returns isError when the API does not return the new action", async () => {
    const [getAutomation, createAction] = routes({});
    const { fetchImpl } = fakeFetch([
      getAutomation,
      { ...createAction, response: { actions: [action(firstActionId, 1)] } },
    ]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, type: "send_for_signature" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("did not return the new action");
  });

  it("does not load the variables for a config without placeholders", async () => {
    const config = { url: "https://example.com/hook", method: "post", fields: [], headers: [] };
    const [getAutomation, createAction] = routes({ type: "webhook_action", config });
    const { fetchImpl, requests } = fakeFetch([getAutomation, createAction]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "webhook_action",
      config,
    });

    expect(result.isError).toBeUndefined();
    expect(requests.map((request) => request.method)).toEqual(["GET", "POST"]);
    expect(JSON.parse(result.content[0].text).available_variables).toBeUndefined();
  });

  it("shows every step when a placeholder names a step that is not before the action", async () => {
    const unknown = "{{ 11111111-2222-4333-8444-555555555555:document:id }}";
    const config = { document_id: unknown, autosign: true };
    const { fetchImpl } = fakeFetch(routes({ config }));
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "send_for_signature",
      config,
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.unverified_placeholders).toEqual([unknown]);
    expect(parsed.available_variables.steps).toHaveLength(1);
  });

  it("flags a data field of a step that lists none, without resending that step's variables", async () => {
    const dataField = `{{ ${triggerId}:document.data_fields:Renewal date }}`;
    const config = {
      document_id: documentIdPlaceholder,
      data_fields: [{ name: "Renews", type: "text", value: dataField }],
    };
    const [getAutomation, createAction, getVariables] = routes({
      type: "create_or_update_data_fields",
      config,
    });
    const [trigger] = variablesResponse.variables;
    const [document, ...others] = trigger.variables;
    const withoutDataFields = {
      variables: [
        {
          ...trigger,
          variables: [
            {
              ...document,
              variables: document.variables?.filter((item) => item.id !== "data_fields"),
            },
            ...others,
          ],
        },
      ],
    };
    const { fetchImpl } = fakeFetch([
      getAutomation,
      createAction,
      { ...getVariables, response: withoutDataFields },
    ]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "create_or_update_data_fields",
      config,
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.unverified_placeholders).toEqual([dataField]);
    expect(parsed.unverified_placeholders_note).toContain("still resolves at run time");
    expect(parsed.available_variables).toBeUndefined();
  });

  it("rejects a list placeholder without a resolver before calling the API", async () => {
    const { fetchImpl, requests } = fakeFetch([]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "share_document",
      config: {
        document_id: documentIdPlaceholder,
        collaborators: [
          {
            email: `{{ list_item:${resolverId}:${triggerId}:document.party:email }}`,
            role: "reviewer",
          },
        ],
        message: "",
      },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("missing from list_item_resolvers");
    expect(requests).toHaveLength(0);
  });

  it("rejects a resolver that points at a different list than its placeholder", async () => {
    const { fetchImpl } = fakeFetch([]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "slack_send_message",
      config: {
        channel_or_user_id: "C024BE91L",
        message: `Signed by {{ list_item:${resolverId}:${triggerId}:document.party:name }}`,
      },
      list_item_resolvers: {
        [resolverId]: { type: "all", list_items_id: "task.assignee" },
      },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("list_items_id task.assignee");
  });

  it("rejects an invalid config before calling the API", async () => {
    const { fetchImpl, requests } = fakeFetch([]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({
      automation_id: automationId,
      type: "send_for_signature",
      config: { document: documentIdPlaceholder },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Invalid config for send_for_signature");
    expect(requests).toHaveLength(0);
  });

  it("still reports the added action when its variables cannot be loaded", async () => {
    const [getAutomation, createAction] = routes({});
    const { fetchImpl } = fakeFetch([
      getAutomation,
      createAction,
      {
        method: "GET",
        path: `/automations/${automationId}/variables/${newActionId}`,
        status: 500,
        response: { error: "boom" },
      },
    ]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, type: "send_for_signature" });

    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.action.id).toBe(newActionId);
    expect(parsed.available_variables.error).toContain("HTTP 500");
  });

  it("gives actions added at the same time consecutive positions", async () => {
    const stored: ReturnType<typeof action>[] = [];
    const orders: number[] = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      // Let the other call run between every request, as a real network would.
      await new Promise((resolve) => setTimeout(resolve, 0));
      let body: unknown = variablesResponse;
      if (init.method === "POST") {
        const { action_order: order } = JSON.parse(init.body as string);
        orders.push(order);
        stored.push(action(`00000000-0000-4000-8000-00000000000${stored.length}`, order));
        body = { actions: stored };
      } else if (url.pathname === `/automations/${automationId}`) {
        body = { id: automationId, published: false, actions: [...stored] };
      }
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);
    const args = { automation_id: automationId, type: "send_for_signature" };

    const results = await Promise.all([handler(args), handler(args)]);

    expect(results.map((result) => result.isError)).toEqual([undefined, undefined]);
    expect(orders).toEqual([1, 2]);
  });

  it("returns isError when the automation is published", async () => {
    const [getAutomation] = routes({});
    const { fetchImpl } = fakeFetch([
      getAutomation,
      {
        method: "POST",
        path: `/automations/${automationId}/actions`,
        status: 422,
        response: { error: { type: "automation_published" } },
      },
    ]);
    const handler = addAutomationActionHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ automation_id: automationId, type: "send_for_signature" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("automation_published");
  });
});
