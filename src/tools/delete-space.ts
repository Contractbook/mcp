import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import { errorMessage, errorResult, errorText, jsonResult, mayHaveHappened } from "./shared.js";
import { checkSpaces, OTHER_COMPANY_RULE, userApprovedSchema } from "./space-checks.js";

export const deleteSpaceConfig = {
  title: "Delete Space",
  description:
    "Deletes a space. The space must have no documents and no sub-spaces: first move its documents elsewhere " +
    "with move_documents and delete or move its sub-spaces. " +
    "It needs the manage permission on the space (see list_spaces). " +
    "Documents moved to the bin have already left the space and don't block the delete. " +
    "Everyone the space was shared with loses it and gets a notification, and this tool cannot bring it back, " +
    "so confirm with the user before deleting a space they did not ask you to delete. " +
    OTHER_COMPANY_RULE,
  inputSchema: z.object({
    space_id: z.uuid().describe("The space id (UUID), from list_spaces"),
    user_approved: userApprovedSchema,
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
};

export type DeleteSpaceArgs = z.infer<typeof deleteSpaceConfig.inputSchema>;

export function deleteSpaceHandler(client: ContractbookClient) {
  return async (args: DeleteSpaceArgs, ctx?: ServerContext) => {
    const signal = ctx?.mcpReq?.signal;
    try {
      const { problem } = await checkSpaces(client, [args.space_id], args.user_approved, signal);
      if (problem) {
        return errorText(problem);
      }
      try {
        await client.deleteSpace(args.space_id, signal);
      } catch (error) {
        if (!mayHaveHappened(error)) {
          throw error;
        }
        return errorText(
          `${errorMessage(error)}. The space may or may not have been deleted. ` +
            "Check with list_spaces before trying again.",
        );
      }
      return jsonResult({ deleted: true, space_id: args.space_id });
    } catch (error) {
      return errorResult(error, {
        workspace_is_not_empty:
          "The space still has documents or sub-spaces in it. " +
          "Move the documents elsewhere with move_documents and delete or move the sub-spaces, then try again.",
        "404": "The space doesn't exist or you don't have the manage permission on it.",
      });
    }
  };
}
