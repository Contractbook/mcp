import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createServer } from "../src/server.js";
import { makeClient } from "./helpers/make-client.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createServer", () => {
  it("registers every tool under the name the descriptions refer to", () => {
    const registerTool = vi.spyOn(McpServer.prototype, "registerTool");

    createServer({ client: makeClient(fetch), appUrl: "https://app.test" });

    expect(registerTool.mock.calls.map(([name]) => name)).toEqual([
      "list_documents",
      "search_documents",
      "get_document_content",
      "list_templates",
      "get_template",
      "create_document_from_template",
      "list_forms",
      "get_automation_step_types",
      "create_automation",
      "add_automation_action",
      "configure_automation_action",
      "list_automations",
      "list_automation_runs",
      "get_automation_run",
    ]);
  });
});
