import { describe, expect, it } from "vitest";

import {
  getAutomationStepTypesConfig,
  getAutomationStepTypesHandler,
} from "../src/tools/get-automation-step-types.js";

describe("getAutomationStepTypesConfig", () => {
  it("rejects an unknown step type", () => {
    expect(() => getAutomationStepTypesConfig.inputSchema.parse({ types: ["send_fax"] })).toThrow();
  });
});

describe("getAutomationStepTypesHandler", () => {
  const handler = getAutomationStepTypesHandler();

  it("lists every trigger and action with a summary and no schemas", async () => {
    const result = await handler({});
    const parsed = JSON.parse(result.content[0].text);

    expect(parsed.triggers).toHaveLength(17);
    expect(parsed.actions).toHaveLength(20);
    expect(parsed.triggers[0]).toEqual({
      type: "contract_signed",
      summary: "A contract is signed, by every party or by each one",
    });
    expect(
      parsed.actions.find((action: { type: string }) => action.type === "slack_send_message"),
    ).toMatchObject({ requires_integration: "slack" });
    expect(result.content[0].text).not.toContain("config_schema");
  });

  it("describes the requested types in full, whether trigger or action", async () => {
    const result = await handler({ types: ["webhook_trigger", "send_for_signature"] });
    const { steps } = JSON.parse(result.content[0].text);

    expect(steps.map((step: { kind: string; type: string }) => [step.kind, step.type])).toEqual([
      ["trigger", "webhook_trigger"],
      ["action", "send_for_signature"],
    ]);
    expect(steps[1].config_schema.required).toEqual(["document_id"]);
    expect(steps[1].config_example).toEqual({
      document_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}",
    });
    expect(steps[0].notes[0]).toContain("url");
  });

  it("describes a type once however often it is asked for", async () => {
    const result = await handler({ types: ["create_draft", "create_draft"] });

    expect(JSON.parse(result.content[0].text).steps).toHaveLength(1);
  });

  it("limits how many types can be described at once", () => {
    const types = ["contract_signed", "draft_created", "create_draft", "share_document"];

    expect(() =>
      getAutomationStepTypesConfig.inputSchema.parse({ types: [...types, "webhook_action"] }),
    ).not.toThrow();
    expect(() =>
      getAutomationStepTypesConfig.inputSchema.parse({
        types: [...types, "webhook_action", "send_for_signature"],
      }),
    ).toThrow();
  });

  it("leaves the placeholder and format patterns out of the schemas, keeping what they mean", async () => {
    const result = await handler({ types: ["share_document", "create_draft"] });
    const [share, draft] = JSON.parse(result.content[0].text).steps;

    expect(result.content[0].text).not.toContain("list_item:[0-9a-fA-F]");
    expect(result.content[0].text).not.toContain("$schema");
    expect(share.config_schema.properties.document_id.anyOf).toEqual([
      { type: "string", format: "uuid" },
      { type: "string", description: "A single variable placeholder" },
    ]);
    expect(draft.config_schema.properties.template_id).toMatchObject({ format: "uuid" });
  });
});
