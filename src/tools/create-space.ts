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

export const createSpaceConfig = {
  title: "Create Space",
  description:
    "Creates a space to organise documents in: a top-level space, or a sub-space when parent_space_id is given. " +
    "Creating a sub-space needs the manage permission on the parent (see list_spaces). " +
    "A sub-space is shared with everyone the parent is shared with. " +
    OTHER_COMPANY_RULE +
    " " +
    "The new space is empty; fill it with move_documents. " +
    "The response includes the space's url in the Contractbook app.",
  inputSchema: z.object({
    name: z.string().trim().min(1).describe("Name of the new space"),
    parent_space_id: z
      .uuid()
      .optional()
      .describe("Create the space inside this space. Omit for a top-level space"),
    user_approved: userApprovedSchema,
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
};

export type CreateSpaceArgs = z.infer<typeof createSpaceConfig.inputSchema>;

export function createSpaceHandler(client: ContractbookClient, appUrl: string) {
  return async (args: CreateSpaceArgs, ctx?: ServerContext) => {
    const signal = ctx?.mcpReq?.signal;
    try {
      if (args.parent_space_id !== undefined) {
        const { problem } = await checkSpaces(
          client,
          [args.parent_space_id],
          args.user_approved,
          signal,
        );
        if (problem) {
          return errorText(problem);
        }
      }
      let space: Space;
      try {
        space = await client.createSpace(args.name, args.parent_space_id, signal);
      } catch (error) {
        if (!mayHaveHappened(error)) {
          throw error;
        }
        return errorText(
          `${errorMessage(error)}. The space may or may not have been created. ` +
            "Check with list_spaces before trying again, so it isn't created twice.",
        );
      }
      return jsonResult({
        space: {
          id: space.id,
          name: space.name,
          url: spaceUrl(appUrl, space.id),
          parent_id: space.parent_id ?? null,
        },
      });
    } catch (error) {
      return errorResult(error, {
        workspace_already_taken:
          "You already have a space with this name in that place. Use it, or pick another name.",
        performer_not_authorized: "You need the manage permission on the parent space.",
        "404": "The parent space doesn't exist or you don't have access to it.",
      });
    }
  };
}
