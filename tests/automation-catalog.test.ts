import { describe, expect, it } from "vitest";

import {
  actions,
  describeStep,
  findStep,
  prepareConfig,
  triggers,
} from "../src/automations/catalog.js";
import type { StepConfig } from "../src/automations/common.js";
import { templateId, triggerId } from "./helpers/automation-fixtures.js";

const context = { apiBaseUrl: "https://api.test" };

function prepare(kind: "trigger" | "action", type: string, config: StepConfig) {
  return prepareConfig(findStep(kind, type)!, config, context);
}

describe("step catalog", () => {
  it.each([...triggers, ...actions])("accepts the $type example", (definition) => {
    expect(() => prepareConfig(definition, definition.example, context)).not.toThrow();
  });

  it("has no type that is both a trigger and an action", () => {
    const types = [...triggers, ...actions].map((definition) => definition.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it("describes a step with a JSON schema of its config", () => {
    const description = describeStep("trigger", findStep("trigger", "draft_created")!);
    expect(description.kind).toBe("trigger");
    expect(description.config_schema).toMatchObject({
      oneOf: [
        { properties: { draft_level: { const: "all" } } },
        { required: ["draft_level", "template_id"] },
      ],
    });
  });
});

describe("trigger configs", () => {
  it("requires the template for a from_template scope", () => {
    expect(() =>
      prepare("trigger", "contract_signed", { document_level: "from_template" }),
    ).toThrow(/template_id/);
  });

  it("rejects a template slug, which would publish but never fire", () => {
    expect(() =>
      prepare("trigger", "contract_signed", {
        document_level: "from_template",
        template_id: "nda-template",
      }),
    ).toThrow(/Invalid config for contract_signed/);
  });

  it("rejects keys the trigger does not have", () => {
    expect(() => prepare("trigger", "draft_created", { document_level: "all" })).toThrow(
      /Invalid config for draft_created/,
    );
  });

  it("requires task_type to be a one-element list", () => {
    expect(() =>
      prepare("trigger", "task_is_done", {
        document_level: "all",
        task_type: "approval",
        start_when: "all_tasks_done",
      }),
    ).toThrow(/task_type/);
  });

  it("rejects a single task for task_due_date_reached, which the builder cannot publish", () => {
    expect(() =>
      prepare("trigger", "task_due_date_reached", {
        task_id: "7b0b8a52-8c26-4f0e-9d5c-2f3f8f1f8c11",
      }),
    ).toThrow(/Invalid config for task_due_date_reached/);
  });

  it("generates the webhook id and url the server expects", () => {
    const config = prepare("trigger", "webhook_trigger", {
      variables: [{ label: "email", field_path: "data.contacts[0].email" }],
    });
    expect(config.webhook_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(config.url).toBe(
      `https://api.test/automations/webhooks/contractbook/${String(config.webhook_id)}`,
    );
    expect(config.variables).toEqual([{ label: "email", field_path: "data.contacts[0].email" }]);
  });

  it("rejects webhook labels that repeat or would break the placeholder", () => {
    const variable = (label: string) => ({ label, field_path: "customer.email" });
    expect(() =>
      prepare("trigger", "webhook_trigger", { variables: [variable("email"), variable("email")] }),
    ).toThrow(/labels must be unique/);
    expect(() =>
      prepare("trigger", "webhook_trigger", { variables: [variable("a }} b")] }),
    ).toThrow(/must not contain/);
  });

  it("rejects a webhook field path the server cannot read", () => {
    expect(() =>
      prepare("trigger", "webhook_trigger", { variables: [{ label: "x", field_path: "data.*" }] }),
    ).toThrow(/field_path/);
  });

  it("requires a numeric Pipedrive stage and a text HubSpot stage", () => {
    expect(() => prepare("trigger", "pipedrive_deal_stage_changed", { stage_id: "3" })).toThrow();
    expect(() => prepare("trigger", "hubspot_deal_stage_changed", { stage_id: 3 })).toThrow();
  });
});

describe("action configs", () => {
  const documentId = `{{ ${triggerId}:document:id }}`;

  function condition(overrides: Record<string, unknown>) {
    return {
      condition_group: {
        operator: "and",
        conditions: [
          {
            variable_placeholder: `{{ ${triggerId}:document:title }}`,
            variable_type: "text",
            operator: "contains",
            arguments: ["NDA"],
            ...overrides,
          },
        ],
        child_groups: [],
      },
    };
  }

  it("rejects nested condition groups, which the builder cannot show", () => {
    const config = condition({});
    config.condition_group.child_groups = [
      { operator: "or", conditions: config.condition_group.conditions, child_groups: [] },
    ] as never;
    expect(() => prepare("action", "only_continue_if", config)).toThrow(/child_groups/);
  });

  it("requires at least one condition", () => {
    expect(() =>
      prepare("action", "only_continue_if", {
        condition_group: { operator: "and", conditions: [], child_groups: [] },
      }),
    ).toThrow(/conditions/);
  });

  it("rejects an operator that does not apply to the variable type", () => {
    expect(() =>
      prepare("action", "only_continue_if", condition({ variable_type: "boolean" })),
    ).toThrow(/contains cannot be used with a boolean variable/);
  });

  it("rejects a comparison without its argument, which would fail on every run", () => {
    expect(() => prepare("action", "only_continue_if", condition({ arguments: [] }))).toThrow(
      /contains takes 1 argument/,
    );
  });

  it("rejects several placeholders where exactly one is expected", () => {
    const id = `{{ ${triggerId}:document:id }}`;
    expect(() => prepare("action", "send_for_signature", { document_id: id })).not.toThrow();
    expect(() =>
      prepare("action", "send_for_signature", {
        document_id: `${id} {{ ${triggerId}:document:title }}`,
      }),
    ).toThrow(/document_id/);
  });

  it("requires the compared variable to be a placeholder", () => {
    expect(() =>
      prepare("action", "only_continue_if", condition({ variable_placeholder: "title" })),
    ).toThrow(/single variable placeholder/);
  });

  it("splits create_draft parties into the parties and signees the API stores", () => {
    const config = prepare("action", "create_draft", {
      template_id: templateId,
      draft: {
        title: "NDA",
        signing_order_mode: "strict",
        parties: [
          {
            type: "company",
            name: "ACME",
            reference: "Recipient",
            signees: [
              { email: "jane@acme.com", full_name: "Jane Doe" },
              { email: `{{ ${triggerId}:document_owner:email }}`, order: 3 },
            ],
          },
        ],
      },
    });
    const draft = config.draft as Record<string, { id?: string }[]>;
    const partyId = draft.visible_parties[0].id;

    expect(draft.visible_parties).toEqual([
      {
        id: partyId,
        type: "company",
        name: "ACME",
        address: "",
        number: "",
        reference: "Recipient",
      },
    ]);
    expect(draft.parties).toEqual([
      {
        visible_party_id: partyId,
        type: "company",
        email: "jane@acme.com",
        full_name: "Jane Doe",
        title: "",
        order: 0,
        signature_verification_methods: ["sms"],
        assigned_data_fields: [],
      },
      {
        visible_party_id: partyId,
        type: "company",
        email: `{{ ${triggerId}:document_owner:email }}`,
        full_name: "",
        title: "",
        order: 1,
        signature_verification_methods: ["sms"],
        assigned_data_fields: [],
      },
    ]);
  });

  function draftWithSignees(mode: string | undefined, orders: (number | undefined)[][]) {
    return prepare("action", "create_draft", {
      template_id: templateId,
      draft: {
        title: "NDA",
        signing_order_mode: mode,
        parties: orders.map((party, partyIndex) => ({
          type: "company",
          signees: party.map((order, index) => ({
            email: `s${partyIndex}-${index}@example.com`,
            order,
          })),
        })),
      },
    }).draft as { signing_order_mode?: string; parties: { order?: number }[] };
  }

  function signeeOrders(mode: string | undefined, orders: (number | undefined)[][]) {
    return draftWithSignees(mode, orders).parties.map((item) => item.order);
  }

  it("numbers signees across parties when a strict order is not spelled out", () => {
    expect(signeeOrders("strict", [[undefined], [undefined, undefined]])).toEqual([0, 1, 2]);
  });

  it.each([
    ["starts later than 0", [[1], [2]], [0, 1]],
    ["has a gap", [[0], [2]], [0, 1]],
    ["repeats a position", [[1], [1, 0]], [1, 2, 0]],
    ["is given for some signees only", [[0], [undefined, undefined]], [0, 1, 2]],
    ["puts a listed-first signee last", [[2], [undefined]], [1, 0]],
  ])("stores a strict order without gaps from 0 when it %s", (_, orders, expected) => {
    expect(signeeOrders("strict", orders)).toEqual(expected);
  });

  it("keeps signees given the same position together in grouped mode", () => {
    expect(signeeOrders("grouped", [[0], [0, 1]])).toEqual([0, 0, 1]);
    expect(signeeOrders("grouped", [[2], [5, 2]])).toEqual([0, 1, 0]);
  });

  it("does not group a signee with one that merely is listed at that position", () => {
    expect(signeeOrders("grouped", [[1], [undefined, 1]])).toEqual([0, 1, 0]);
  });

  it("stores no positions when signing in any order", () => {
    expect(signeeOrders("random", [[0], [1]])).toEqual([undefined, undefined]);
  });

  it("saves a strict order when positions are given without a mode", () => {
    const draft = draftWithSignees(undefined, [[1], [0]]);

    expect(draft.signing_order_mode).toBe("strict");
    expect(draft.parties.map((item) => item.order)).toEqual([1, 0]);
  });

  it("saves no mode when neither a mode nor a position is given", () => {
    const draft = draftWithSignees(undefined, [[undefined], [undefined]]);

    expect(draft.signing_order_mode).toBeUndefined();
    expect(draft.parties.map((item) => item.order)).toEqual([undefined, undefined]);
  });

  it("stores everything the web app's builder reads, even for a draft with only a title", () => {
    expect(
      prepare("action", "create_draft", { template_id: templateId, draft: { title: "NDA" } }),
    ).toEqual({
      template_id: templateId,
      draft: {
        title: "NDA",
        message: { content: "" },
        data_fields: [],
        attachments: [],
        dynamic_tables: [],
        visible_parties: [],
        parties: [],
      },
    });
  });

  it("requires a draft title, as the builder does", () => {
    expect(() => prepare("action", "create_draft", { template_id: templateId, draft: {} })).toThrow(
      /title/,
    );
  });

  const draftOf = (draft: Record<string, unknown>) => () =>
    prepare("action", "create_draft", {
      template_id: templateId,
      draft: { title: "NDA", ...draft },
    });

  it("rejects a draft title of spaces only, which the builder cannot publish", () => {
    expect(draftOf({ title: " " })).toThrow(/title/);
  });

  it("rejects a signee email used twice, also across parties and in another case", () => {
    const partyOf = (email: string) => ({ type: "company", signees: [{ email }] });

    expect(
      draftOf({ parties: [partyOf("ana@example.com"), partyOf("ben@example.com")] }),
    ).not.toThrow();
    expect(draftOf({ parties: [partyOf("ana@example.com"), partyOf("Ana@Example.com")] })).toThrow(
      /must not be used twice/,
    );
  });

  it.each([
    ["another scheme", "ftp://example.com/terms.pdf"],
    ["a host without a domain", "http://localhost/terms.pdf"],
  ])("rejects an attachment URL with %s, which fails the publish check", (_, source) => {
    expect(draftOf({ attachments: [{ source: "https://example.com/terms.pdf" }] })).not.toThrow();
    expect(draftOf({ attachments: [{ source }] })).toThrow(
      /full http or https URL[\s\S]*attachments\[0\]\.source/,
    );
  });

  it("rejects the same attachment twice", () => {
    const source = "https://example.com/terms.pdf";

    expect(draftOf({ attachments: [{ source }, { source }] })).toThrow(/attached twice/);
  });

  it("stores an empty relationship list for a Salesforce trigger that names none", () => {
    expect(
      prepare("trigger", "salesforce_opportunity_stage_changed", { stage_name: "Closed Won" }),
    ).toEqual({ stage_name: "Closed Won", selected_relationships: [] });
    expect(prepare("trigger", "salesforce_flow_executed", { object_type: "Account" })).toEqual({
      object_type: "Account",
      selected_relationships: [],
    });
  });

  it("requires every key move_to_space reads, including a null parent", () => {
    expect(() =>
      prepare("action", "move_to_space", {
        document_id: documentId,
        workspace_reference: "Signed",
      }),
    ).toThrow(/target_workspace_reference/);
  });

  it("rejects duplicate labels within a transform_data action", () => {
    const definition = { variable: documentId, label: "Email" };
    expect(() =>
      prepare("action", "transform_data", {
        transform_type: "extract_email",
        definitions: [definition, definition],
      }),
    ).toThrow(/labels must be unique/);
  });

  it("rejects a time scale on a month-boundary date calculation", () => {
    expect(() =>
      prepare("action", "transform_data", {
        transform_type: "date_calculation",
        definitions: [
          {
            variable: documentId,
            label: "Month end",
            operator: "last_day_of_month",
            time_scale: "days",
          },
        ],
      }),
    ).toThrow(/Invalid config for transform_data/);
  });

  it("requires at least one assignee and a due date for a task", () => {
    expect(() =>
      prepare("action", "request_review", {
        document_id: documentId,
        title: "Review",
        description: "",
        assignees: [],
        followers: [],
        alerts: [],
      }),
    ).toThrow(/assignees[\s\S]*due_date|due_date[\s\S]*assignees/);
  });

  const task = {
    document_id: documentId,
    title: "Review",
    description: "",
    assignees: [{ email: "legal@example.com" }],
    followers: [],
    alerts: [],
  };
  const inDays = (days: number) => ({
    type: "relative_to_execution_date",
    offset: { num_units: days, time_scale: "days", backwards: false },
  });

  it("rejects a task offset of zero, which the builder cannot publish", () => {
    expect(() =>
      prepare("action", "request_review", { ...task, due_date: inDays(1) }),
    ).not.toThrow();
    expect(() => prepare("action", "request_review", { ...task, due_date: inDays(0) })).toThrow(
      /num_units/,
    );
  });

  it("rejects an alert after the due date, which fails every run", () => {
    const alertAt = (backwards: boolean) => ({
      type: "relative_to_due_date",
      offset: { num_units: 1, time_scale: "days", backwards },
    });
    const withAlert = (backwards: boolean) => ({
      ...task,
      due_date: inDays(3),
      alerts: [alertAt(backwards)],
    });

    expect(() => prepare("action", "request_review", withAlert(true))).not.toThrow();
    expect(() => prepare("action", "request_review", withAlert(false))).toThrow(/backwards/);
  });

  it.each([
    ["a date with a time", "2999-01-01T10:00:00Z"],
    ["a date in the past", "2001-01-01"],
  ])("rejects %s as a fixed task date", (_, input) => {
    const fixed = (value: string) => ({ type: "manual_or_variable", input: value });

    expect(() =>
      prepare("action", "request_review", { ...task, due_date: fixed("2999-01-01") }),
    ).not.toThrow();
    expect(() => prepare("action", "request_review", { ...task, due_date: fixed(input) })).toThrow(
      /due_date/,
    );
  });

  it("rejects a date calculation by zero units", () => {
    const calculation = (units: unknown) => ({
      transform_type: "date_calculation",
      definitions: [
        {
          variable: documentId,
          label: "Later",
          operator: "add",
          time_scale: "days",
          num_units: units,
        },
      ],
    });

    expect(() => prepare("action", "transform_data", calculation("30"))).not.toThrow();
    expect(() => prepare("action", "transform_data", calculation(0))).toThrow(/num_units/);
    expect(() => prepare("action", "transform_data", calculation("0"))).toThrow(/num_units/);
  });

  it("rejects a condition that compares with an empty value", () => {
    expect(() =>
      prepare("action", "only_continue_if", {
        condition_group: {
          operator: "and",
          conditions: [
            {
              variable_placeholder: documentId,
              variable_type: "text",
              operator: "is_equal_to",
              arguments: [""],
            },
          ],
          child_groups: [],
        },
      }),
    ).toThrow(/arguments/);
  });

  it.each([
    ["a signee email that is neither an email nor a placeholder", { email: "Jane Doe" }, /email/],
    [
      "an empty list of signature types",
      { email: "jane@acme.com", signature_verification_methods: [] },
      /signature_verification_methods/,
    ],
  ])("rejects %s", (_, signee, message) => {
    expect(() =>
      prepare("action", "create_draft", {
        template_id: templateId,
        draft: { title: "NDA", parties: [{ type: "company", signees: [signee] }] },
      }),
    ).toThrow(message);
  });

  it("accepts a signee email built from a placeholder", () => {
    expect(() =>
      prepare("action", "create_draft", {
        template_id: templateId,
        draft: {
          title: "NDA",
          parties: [
            { type: "company", signees: [{ email: `{{ ${triggerId}:document_owner:email }}` }] },
          ],
        },
      }),
    ).not.toThrow();
  });

  const webhook = { url: "https://example.com/hook", method: "post", fields: [], headers: [] };

  it.each([
    ["a URL without a scheme", { url: "example.com/hook" }, /url/],
    [
      "a body key that is not a path",
      { fields: [{ name: "customer email", value: "x" }] },
      /fields/,
    ],
    [
      "a body key used twice",
      {
        fields: [
          { name: "id", value: "1" },
          { name: "id", value: "2" },
        ],
      },
      /names must be unique/,
    ],
    ["an empty body value", { fields: [{ name: "id", value: " " }] }, /fields/],
    ["a header without a value", { headers: [{ name: "X-Token", value: "" }] }, /headers/],
  ])("rejects a webhook action with %s", (_, change, message) => {
    expect(() => prepare("action", "webhook_action", webhook)).not.toThrow();
    expect(() => prepare("action", "webhook_action", { ...webhook, ...change })).toThrow(message);
  });

  it("says what a webhook URL must look like when it turns one down", () => {
    expect(() =>
      prepare("action", "webhook_action", { ...webhook, url: "http://localhost:4000/hook" }),
    ).toThrow(/not localhost/);
  });

  it("accepts a webhook URL that comes from a placeholder", () => {
    expect(() =>
      prepare("action", "webhook_action", {
        ...webhook,
        url: `{{ ${triggerId}:document.data_fields:Callback URL }}`,
      }),
    ).not.toThrow();
  });

  it.each([
    ["a date in another format", { type: "date", value: "01/02/2026" }, /YYYY-MM-DD/],
    ["a number that is not one", { type: "number", value: "abc" }, /plain number/],
    [
      "a checkbox that is neither true nor false",
      { type: "checkbox", value: "yes" },
      /true or false/,
    ],
    [
      "number formatting on a date field",
      { type: "date", value: "2026-02-01", formatting: { grouping: "dot", fractional: false } },
      /number formatting cannot be used on a date field/,
    ],
    [
      "a date format the API does not know",
      { type: "date", value: "2026-02-01", formatting: { date: "DD.MM.YY" } },
      /formatting/,
    ],
  ])("rejects a data field with %s, which would fail on publish", (_, field, message) => {
    expect(() =>
      prepare("action", "create_or_update_data_fields", {
        document_id: documentId,
        data_fields: [{ name: "Field", ...field }],
      }),
    ).toThrow(message);
  });

  it("leaves a data field value with a placeholder to be checked when it runs", () => {
    expect(() =>
      prepare("action", "create_or_update_data_fields", {
        document_id: documentId,
        data_fields: [
          { name: "Signed", type: "date", value: `{{ ${triggerId}:document:signed_at }}` },
          {
            name: "Value",
            type: "number",
            value: "1200.50",
            formatting: { grouping: "dot", fractional: true },
          },
        ],
      }),
    ).not.toThrow();
  });

  it("keeps extra Zenegy employee fields", () => {
    const config = {
      cpr: "1010101234",
      email: "a@example.com",
      name: "Ada",
      address: "Main St 1",
      city: "Aarhus",
      postal_number: "8000",
      salary_mode: "1",
      kr_rate: 180,
    };
    expect(prepare("action", "zenegy_upsert_employee", config)).toEqual(config);
  });

  it("requires the Zenegy fields the builder asks for", () => {
    expect(() =>
      prepare("action", "zenegy_upsert_employee", { cpr: "1010101234", email: "a@example.com" }),
    ).toThrow(/address/);
  });

  it("stores an empty relationship list for a Salesforce update that names none", () => {
    const config = {
      opportunity_id: "006xx0000012345",
      properties: [{ name: "StageName", value: "Closed Won" }],
    };
    expect(prepare("action", "salesforce_update_opportunity", config)).toEqual({
      ...config,
      selected_relationships: [],
    });
    expect(
      prepare("action", "salesforce_update_opportunity", {
        ...config,
        selected_relationships: ["Account"],
      }),
    ).toMatchObject({ selected_relationships: ["Account"] });
  });

  it("requires QuickBooks quantities and amounts as strings", () => {
    expect(() =>
      prepare("action", "quickbooks_create_invoice", {
        customer_name: "ACME",
        items: [
          {
            name: "Consulting",
            type: "Service",
            description: "Hours",
            tax: "NON",
            quantity: 10,
            amount: "150.00",
          },
        ],
      }),
    ).toThrow(/quantity/);
  });
});
