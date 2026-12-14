import { McpServer } from "@modelcontextprotocol/server";

import type { ContractbookClient } from "./contractbook/client.js";
import {
  createDocumentFromTemplateConfig,
  createDocumentFromTemplateHandler,
} from "./tools/create-document-from-template.js";
import { createSpaceConfig, createSpaceHandler } from "./tools/create-space.js";
import { deleteSpaceConfig, deleteSpaceHandler } from "./tools/delete-space.js";
import {
  getDocumentContentConfig,
  getDocumentContentHandler,
} from "./tools/get-document-content.js";
import { getTemplateConfig, getTemplateHandler } from "./tools/get-template.js";
import { listDocumentsConfig, listDocumentsHandler } from "./tools/list-documents.js";
import { listSpacesConfig, listSpacesHandler } from "./tools/list-spaces.js";
import { listTemplatesConfig, listTemplatesHandler } from "./tools/list-templates.js";
import { moveDocumentsConfig, moveDocumentsHandler } from "./tools/move-documents.js";
import { moveSpaceConfig, moveSpaceHandler } from "./tools/move-space.js";
import { renameSpaceConfig, renameSpaceHandler } from "./tools/rename-space.js";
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
  server.registerTool("list_spaces", listSpacesConfig, listSpacesHandler(client, appUrl));
  server.registerTool("create_space", createSpaceConfig, createSpaceHandler(client, appUrl));
  server.registerTool("rename_space", renameSpaceConfig, renameSpaceHandler(client, appUrl));
  server.registerTool("move_space", moveSpaceConfig, moveSpaceHandler(client, appUrl));
  server.registerTool("delete_space", deleteSpaceConfig, deleteSpaceHandler(client));
  server.registerTool("move_documents", moveDocumentsConfig, moveDocumentsHandler(client, appUrl));

  return server;
}
