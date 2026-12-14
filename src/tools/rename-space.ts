import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ContractbookClient, Space } from "../contractbook/client.js";
import {
  errorMessage,
  errorResult,
  errorText,
  jsonResult,
  mayHaveHappened,
  spaceUrl,
} from "./shared.js";
import { checkSpaces, OTHER_COMPANY_RULE, userApprovedSchema } from "./space-checks.js";

export const renameSpaceConfig = {
  title: "Rename Space",
  description:
    "Renames a space. Needs the manage permission on it (see list_spaces). " +
    "Its documents, sub-spaces and the people it is shared with stay as they are. " +
    OTHER_COMPANY_RULE,
  inputSchema: z.object({
    space_id: z.uuid().describe("The space id (UUID), from list_spaces"),
    name: z.string().trim().min(1).describe("New name of the space"),
    user_approved: userApprovedSchema,
  }),
  annotations: {
    readOnlyHint: false,
    // The old name is overwritten.
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
};

export type RenameSpaceArgs = z.infer<typeof renameSpaceConfig.inputSchema>;

export function renameSpaceHandler(client: ContractbookClient, appUrl: string) {
  return async (args: RenameSpaceArgs, ctx?: ServerContext) => {
    const signal = ctx?.mcpReq?.signal;
    try {
      const { problem } = await checkSpaces(client, [args.space_id], args.user_approved, signal);
      if (problem) {
        return errorText(problem);
      }
      let space: Space;
      try {
        space = await client.renameSpace(args.space_id, args.name, signal);
      } catch (error) {
        if (!mayHaveHappened(error)) {
          throw error;
        }
        return errorText(
          `${errorMessage(error)}. The space may or may not have been renamed. ` +
            "Check with list_spaces before trying again.",
        );
      }
      return jsonResult({
        space: { id: space.id, name: space.name, url: spaceUrl(appUrl, space.id) },
      });
    } catch (error) {
      return errorResult(error, {
        "404": "The space doesn't exist or you don't have the manage permission on it.",
      });
    }
  };
}
