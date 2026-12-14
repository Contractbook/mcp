import { z } from "zod";

import type { ContractbookClient, ListDocumentsResponse } from "../contractbook/client.js";
import { documentUrl, errorResult, jsonResult, spaceUrl } from "./shared.js";

const documentStates = [
  "draft",
  "rejected",
  "changes_requested",
  "pending",
  "signed",
  "irrelevant",
] as const;

const documentTypes = ["draft", "stored_contract", "contract"] as const;

const documentContexts = ["my_documents", "team_documents", "workspace"] as const;

export const listDocumentsConfig = {
  title: "List Documents",
  description:
    "Lists documents with filtering, sorting and cursor-based pagination. " +
    "Use the title filter to search documents by title (case-insensitive partial match). " +
    "Use space_id to list the documents in a space. " +
    "Each document includes the space it is in, as space: {id, name, url}; " +
    "space is null when the document isn't in any space you have access to. " +
    "Each document includes its url in the Contractbook app; use it whenever you link to a document " +
    "and never build document links yourself. " +
    "To fetch the next page, pass the cursor returned by the previous call.",
  inputSchema: z.object({
    title: z
      .string()
      .optional()
      .describe("Filter by document title (case-insensitive partial match)"),
    states: z.array(z.enum(documentStates)).optional().describe("Filter by document states"),
    types: z.array(z.enum(documentTypes)).optional().describe("Filter by document types"),
    tags: z.array(z.string()).optional().describe("Filter by tags"),
    context: z
      .array(z.enum(documentContexts))
      .optional()
      .describe(
        "Filter by context: my_documents (directly accessible), team_documents (accessible by team members), workspace (accessible through contract spaces). Defaults to my_documents, or to all three when space_id is given; pass all three to get the documents you reach in any of these ways",
      ),
    space_id: z
      .uuid()
      .optional()
      .describe(
        "Only documents directly in this space, not in its sub-spaces (space id from list_spaces)",
      ),
    updated_at_gte: z
      .string()
      .optional()
      .describe("Filter by minimum update date-time, inclusive (ISO 8601)"),
    updated_at_lt: z
      .string()
      .optional()
      .describe("Filter by maximum update date-time, non-inclusive (ISO 8601)"),
    signed_at_gte: z
      .string()
      .optional()
      .describe("Filter by minimum signing date-time, inclusive (ISO 8601)"),
    signed_at_lt: z
      .string()
      .optional()
      .describe("Filter by maximum signing date-time, non-inclusive (ISO 8601)"),
    page_size: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Page size (default 25, max 100)"),
    cursor: z.string().optional().describe("Cursor of the next page, from the previous response"),
    sort_column: z
      .enum(["created_at", "updated_at", "title"])
      .optional()
      .describe("Column to sort by (default created_at)"),
    sort_direction: z.enum(["asc", "desc"]).optional().describe("Sort direction (default desc)"),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export type ListDocumentsArgs = z.infer<typeof listDocumentsConfig.inputSchema>;

export function listDocumentsHandler(client: ContractbookClient, appUrl: string) {
  return async (args: ListDocumentsArgs) => {
    try {
      const response = await client.listDocuments(buildParams(args));
      return jsonResult(formatListResponse(response, appUrl));
    } catch (error) {
      return errorResult(error);
    }
  };
}

export function buildParams(args: ListDocumentsArgs): Record<string, string | string[]> {
  const params: Record<string, string | string[]> = {};

  if (args.title) {
    params.title = args.title;
  }
  if (args.states?.length) {
    params["states[]"] = args.states;
  }
  if (args.types?.length) {
    params["types[]"] = args.types;
  }
  if (args.tags?.length) {
    params["tags[]"] = args.tags;
  }
  if (args.context?.length) {
    params["context[]"] = args.context;
  } else if (args.space_id) {
    // A space holds documents the user reaches in different ways; the default context hides some.
    params["context[]"] = [...documentContexts];
  }
  if (args.space_id) {
    params.workspace_id = args.space_id;
  }
  if (args.updated_at_gte) {
    params.updated_at_gte = args.updated_at_gte;
  }
  if (args.updated_at_lt) {
    params.updated_at_lt = args.updated_at_lt;
  }
  if (args.signed_at_gte) {
    params.signed_at_gte = args.signed_at_gte;
  }
  if (args.signed_at_lt) {
    params.signed_at_lt = args.signed_at_lt;
  }
  if (args.page_size !== undefined) {
    params.page_size = String(args.page_size);
  }
  if (args.cursor) {
    params.cursor = args.cursor;
  }
  if (args.sort_column) {
    params.sort_column = args.sort_column;
  }
  if (args.sort_direction) {
    params.sort_direction = args.sort_direction;
  }

  return params;
}

function formatListResponse(response: ListDocumentsResponse, appUrl: string) {
  return {
    documents: (response.documents ?? []).map((document) => ({
      id: document.id,
      url: documentUrl(appUrl, document),
      title: document.title,
      state: document.state,
      type: document.type,
      tags: document.tags,
      created_at: document.created_at,
      updated_at: document.updated_at,
      signed_at: document.signed_at,
      space: document.workspace
        ? {
            id: document.workspace.id,
            name: document.workspace.name,
            url: spaceUrl(appUrl, document.workspace.id),
          }
        : null,
      owner: document.owner && {
        full_name: document.owner.full_name,
        email: document.owner.email,
      },
      parties: document.parties?.map((party) => ({
        name: party.name,
        reference: party.reference,
        signees: party.signees?.map((signee) => ({
          full_name: signee.full_name,
          email: signee.email,
          signed_at: signee.signed_at,
        })),
      })),
    })),
    cursor: response.pagination_meta?.cursor ?? null,
  };
}
