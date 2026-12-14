import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  type ContractbookClient,
  SPACE_SEARCH_LIMIT,
  type SpaceNode,
} from "../contractbook/client.js";
import { errorResult, errorText, jsonResult, sameId, spaceUrl } from "./shared.js";

// A company can have hundreds of spaces at one level; more would crowd out everything else.
export const MAX_LISTED_SPACES = 100;

export const listSpacesConfig = {
  title: "List Spaces",
  description:
    "Lists the spaces that documents are organised in. Spaces form a tree. " +
    "With no arguments it returns the top-level spaces; with parent_space_id, the sub-spaces directly inside that space; " +
    "with query, the spaces at any level whose name contains the text, each with its path from the top. " +
    "query only finds spaces where you have manage_space_content. " +
    "Each space has sub_space_count, which tells you whether there is more below it (it can include sub-spaces you can't see), " +
    "and permissions, what you can do there: " +
    "view_space_content (see its documents), manage_space_content (move documents into it), " +
    "link_documents (link its documents to other documents), " +
    "manage (rename, delete or move the space, and create sub-spaces in it). " +
    "A space with no permissions is only shown because one of its sub-spaces is shared with you. " +
    "Such a space can belong to another company; then its sub-spaces can't be listed, and query finds yours. " +
    "shared_from_another_company: true marks a space that another company shares with you, " +
    "and spaces found inside one. " +
    "Marked or not, renaming, deleting or moving another company's spaces or the spaces inside one, " +
    "creating sub-spaces in them or moving documents into them needs the user's approval. " +
    "To see the documents in a space, call list_documents with space_id. " +
    "Each space includes its url in the Contractbook app; use it whenever you link to a space.",
  inputSchema: z.object({
    parent_space_id: z
      .uuid()
      .optional()
      .describe("List the sub-spaces directly inside this space. Omit for the top-level spaces"),
    query: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe(
        `Find spaces by name at any level (case-insensitive partial match, at most ${SPACE_SEARCH_LIMIT} results). Cannot be combined with parent_space_id`,
      ),
  }),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export type ListSpacesArgs = z.infer<typeof listSpacesConfig.inputSchema>;

export function listSpacesHandler(client: ContractbookClient, appUrl: string) {
  return async (args: ListSpacesArgs, ctx?: ServerContext) => {
    if (args.query !== undefined && args.parent_space_id !== undefined) {
      return errorText("Pass either query or parent_space_id, not both.");
    }
    try {
      const fetched = await fetchSpaces(client, args, ctx?.mcpReq?.signal);
      // Only the sub-spaces of a template space can be template spaces; the other calls ask for
      // document spaces.
      const spaces = fetched.filter((space) => space.type !== "template");
      return jsonResult({
        spaces: spaces.slice(0, MAX_LISTED_SPACES).map((space) => formatSpace(space, appUrl)),
        ...note(args, spaces.length, spaces.length < fetched.length),
      });
    } catch (error) {
      return errorResult(error, {
        "404":
          "The parent space doesn't exist or you don't have access to it. " +
          "If it is a top-level space with no permissions, it belongs to another company; " +
          "find your spaces inside it with query.",
      });
    }
  };
}

function note(args: ListSpacesArgs, count: number, templates: boolean) {
  if (templates) {
    return {
      note: "Spaces for templates are left out; these tools only work on spaces for documents.",
    };
  }
  if (args.query !== undefined && count >= SPACE_SEARCH_LIMIT) {
    return {
      note: `Only the first ${SPACE_SEARCH_LIMIT} matches are shown; use a longer query to narrow them down.`,
    };
  }
  if (count > MAX_LISTED_SPACES) {
    return {
      note:
        `Only the first ${MAX_LISTED_SPACES} of ${count} spaces are shown. ` +
        "query finds the others where you have manage_space_content.",
    };
  }
  return {};
}

function fetchSpaces(
  client: ContractbookClient,
  args: ListSpacesArgs,
  signal: AbortSignal | undefined,
): Promise<SpaceNode[]> {
  if (args.query !== undefined) {
    return searchSpaces(client, args.query, signal);
  }
  if (args.parent_space_id !== undefined) {
    return client.listChildSpaces(args.parent_space_id, signal);
  }
  return client.listRootSpaces(signal);
}

/**
 * Search results carry every space above them, top first. Above a space that another company shares
 * with the caller, those are that company's spaces, which the caller has no access to: they are cut
 * off, as the API's own ancestors route does, and the result is marked as shared.
 */
async function searchSpaces(
  client: ContractbookClient,
  query: string,
  signal: AbortSignal | undefined,
): Promise<SpaceNode[]> {
  const [results, roots] = await Promise.all([
    client.searchSpaces(query, signal),
    // The top-level spaces include, marked external, the topmost spaces other companies share.
    client.listRootSpaces(signal),
  ]);
  const shared = roots.filter((root) => root.is_external);
  return results.map((result) => {
    const ancestors = result.ancestors ?? [];
    const chain = [...ancestors, { id: result.id, name: result.name }];
    const top = chain.findIndex((node) => shared.some((root) => sameId(root.id, node.id)));
    return top === -1 ? result : { ...result, ancestors: ancestors.slice(top), is_external: true };
  });
}

function formatSpace(space: SpaceNode, appUrl: string) {
  // Search results carry the chain of spaces above them, top first, instead of a parent_id.
  const ancestors = space.ancestors;
  return {
    id: space.id,
    name: space.name,
    url: spaceUrl(appUrl, space.id),
    parent_id: ancestors ? (ancestors.at(-1)?.id ?? null) : (space.parent_id ?? null),
    path: ancestors?.map((ancestor) => ancestor.name),
    sub_space_count: space.children_count,
    permissions: space.allowed_permissions,
    shared_from_another_company: space.is_external || undefined,
  };
}
