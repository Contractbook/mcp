import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import {
  errorMessage,
  errorText,
  explainError,
  jsonResult,
  mayHaveHappened,
  spaceUrl,
} from "./shared.js";
import { checkSpaces, OTHER_COMPANY_RULE, userApprovedSchema } from "./space-checks.js";

// The API moves the documents in one transaction, with dozens of queries per document.
export const MAX_DOCUMENTS_PER_MOVE = 50;

export const moveDocumentsConfig = {
  title: "Move Documents",
  description:
    "Moves one or more documents into a space. Each document leaves the space it is in now among your company's spaces, " +
    "so people who could see it only through that space lose access, and everyone the target space is shared with can see it. " +
    OTHER_COMPANY_RULE +
    " " +
    "All documents are moved or none: if any of them cannot be moved, nothing changes. " +
    "You need manage_space_content on the target space (see list_spaces) and the right to manage each document, " +
    "usually as its owner or through manage_space_content on the space it is in now. " +
    "A move into a space that is being moved is refused. A move out of one may or may not be, " +
    "so after move_space reports in_progress for a space, don't move documents out of it until " +
    "list_spaces shows it in its new place. " +
    "Who can see a document changes with its space, so confirm with the user before moving documents " +
    "they did not ask you to move. " +
    "Get document ids from list_documents or search_documents, and the target from list_spaces or create_space. " +
    "list_documents shows the space each document is in now.",
  inputSchema: z.object({
    document_ids: z
      .array(z.uuid())
      .min(1)
      .max(MAX_DOCUMENTS_PER_MOVE)
      .describe(`Ids (UUID) of the documents to move, at most ${MAX_DOCUMENTS_PER_MOVE} per call`),
    target_space_id: z
      .uuid()
      .describe("The space to move the documents into (UUID), from list_spaces"),
    user_approved: userApprovedSchema,
  }),
  annotations: {
    readOnlyHint: false,
    // People who could see a document through the space it leaves lose access.
    destructiveHint: true,
    // A repeat records the move again for every document.
    idempotentHint: false,
    openWorldHint: true,
  },
};

export type MoveDocumentsArgs = z.infer<typeof moveDocumentsConfig.inputSchema>;

export function moveDocumentsHandler(client: ContractbookClient, appUrl: string) {
  return async (args: MoveDocumentsArgs, ctx?: ServerContext) => {
    const signal = ctx?.mcpReq?.signal;
    // The API counts a repeated id as a document it could not find.
    const documentIds = [...new Set(args.document_ids.map((id) => id.toLowerCase()))];

    let targetName: string | undefined;
    try {
      const {
        spaces: [target],
        problem,
      } = await checkSpaces(client, [args.target_space_id], args.user_approved, signal);
      if (problem) {
        return errorText(`Nothing was moved. ${problem}`);
      }
      targetName = target.name;
    } catch (error) {
      return errorText(
        `Nothing was moved. ${explainError(error, {
          "404": "The target space doesn't exist or you don't have access to it.",
        })}`,
      );
    }

    try {
      await client.moveDocumentsToSpace(documentIds, args.target_space_id, signal);
    } catch (error) {
      return moveFailed(error);
    }
    return jsonResult({
      moved_document_ids: documentIds,
      space: {
        id: args.target_space_id,
        name: targetName,
        url: spaceUrl(appUrl, args.target_space_id),
      },
    });
  };
}

function moveFailed(error: unknown) {
  if (mayHaveHappened(error)) {
    return errorText(
      `${errorMessage(error)}. The documents may or may not have been moved. ` +
        "Check with list_documents and space_id before trying again.",
    );
  }
  // The API moves the documents in one transaction, so a refused move changed nothing.
  return errorText(
    `Nothing was moved. ${explainError(error, {
      workspace_permission: "You need manage_space_content on the target space.",
      workspace_is_being_moved:
        "The target space, or a space one of the documents is in, is being moved right now. " +
        "Try again in a minute or two. If it stays like this, the move may have stopped halfway, " +
        "and the user should contact Contractbook support.",
      "403": "You don't have the right to manage at least one of the documents.",
      "404": "The space or one of the documents doesn't exist or you don't have access to it.",
    })}`,
  );
}
