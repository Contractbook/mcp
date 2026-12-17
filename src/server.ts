import { McpServer } from "@modelcontextprotocol/server";

import type { ContractbookClient } from "./contractbook/client.js";
import {
  addAutomationActionConfig,
  addAutomationActionHandler,
} from "./tools/add-automation-action.js";
import {
  configureAutomationActionConfig,
  configureAutomationActionHandler,
} from "./tools/configure-automation-action.js";
import { createAutomationConfig, createAutomationHandler } from "./tools/create-automation.js";
import {
  createDocumentFromTemplateConfig,
  createDocumentFromTemplateHandler,
} from "./tools/create-document-from-template.js";
import { getAutomationRunConfig, getAutomationRunHandler } from "./tools/get-automation-run.js";
import {
  getAutomationStepTypesConfig,
  getAutomationStepTypesHandler,
} from "./tools/get-automation-step-types.js";
import {
  getDocumentContentConfig,
  getDocumentContentHandler,
} from "./tools/get-document-content.js";
import { getTemplateConfig, getTemplateHandler } from "./tools/get-template.js";
import {
  listAutomationRunsConfig,
  listAutomationRunsHandler,
} from "./tools/list-automation-runs.js";
import { listAutomationsConfig, listAutomationsHandler } from "./tools/list-automations.js";
import { listDocumentsConfig, listDocumentsHandler } from "./tools/list-documents.js";
import { listFormsConfig, listFormsHandler } from "./tools/list-forms.js";
import { listTemplatesConfig, listTemplatesHandler } from "./tools/list-templates.js";
import { searchDocumentsConfig, searchDocumentsHandler } from "./tools/search-documents.js";

export interface ServerDependencies {
  client: ContractbookClient;
  appUrl: string;
}

export function createServer({ client, appUrl }: ServerDependencies): McpServer {
  const server = new McpServer({
    name: "contractbook-mcp",
    version: __VERSION__,
  });

  server.registerTool("list_documents", listDocumentsConfig, listDocumentsHandler(client, appUrl));
  server.registerTool(
    "search_documents",
    searchDocumentsConfig,
    searchDocumentsHandler(client, appUrl),
  );
  server.registerTool(
    "get_document_content",
    getDocumentContentConfig,
    getDocumentContentHandler(client),
  );
  server.registerTool("list_templates", listTemplatesConfig, listTemplatesHandler(client));
  server.registerTool("get_template", getTemplateConfig, getTemplateHandler(client));
  server.registerTool(
    "create_document_from_template",
    createDocumentFromTemplateConfig,
    createDocumentFromTemplateHandler(client, appUrl),
  );
  server.registerTool("list_forms", listFormsConfig, listFormsHandler(client));
  server.registerTool(
    "get_automation_step_types",
    getAutomationStepTypesConfig,
    getAutomationStepTypesHandler(),
  );
  server.registerTool(
    "create_automation",
    createAutomationConfig,
    createAutomationHandler(client, appUrl),
  );
  server.registerTool(
    "add_automation_action",
    addAutomationActionConfig,
    addAutomationActionHandler(client, appUrl),
  );
  server.registerTool(
    "configure_automation_action",
    configureAutomationActionConfig,
    configureAutomationActionHandler(client, appUrl),
  );
  server.registerTool(
    "list_automations",
    listAutomationsConfig,
    listAutomationsHandler(client, appUrl),
  );
  server.registerTool(
    "list_automation_runs",
    listAutomationRunsConfig,
    listAutomationRunsHandler(client, appUrl),
  );
  server.registerTool(
    "get_automation_run",
    getAutomationRunConfig,
    getAutomationRunHandler(client, appUrl),
  );

  return server;
}
