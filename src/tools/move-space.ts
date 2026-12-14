import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ContractbookClient, Space } from "../contractbook/client.js";
import {
  errorMessage,
  errorResult,
  errorText,
  jsonResult,
  mayHaveHappened,
  sameId,
  spaceUrl,
} from "./shared.js";
import { checkSpaces, OTHER_COMPANY_RULE, quoted, userApprovedSchema } from "./space-checks.js";

// Contractbook moves a space in a background job. The tool checks on it after each of these waits,
// and stops waiting after MOVE_WAIT_MS even if a check is still running.
export const MOVE_CHECK_DELAYS_MS = [500, 1000, 1500, 2000];
export const MOVE_WAIT_MS = 6000;

export const moveSpaceConfig = {
  title: "Move Space",
  description:
    "Moves a space, with all its documents and sub-spaces, into another space. " +
    "Needs the manage permission on both spaces (see list_spaces). " +
    OTHER_COMPANY_RULE +
    " " +
    "Access follows the new place: people who had the space through its old parent spaces lose it, " +
    "and everyone the target space is shared with gets it, so check with the user when that matters. " +
    "A space cannot be moved into itself or one of its own sub-spaces, into a space that already has a sub-space " +
    "of the same name, or to the top level. " +
    "Contractbook moves the space in the background. The result's status is moved once the move is confirmed, " +
    "already_there when the space was already in the target (nothing changed), " +
    "or in_progress when it has not finished within a few seconds, which happens with large spaces; " +
    "then follow the result's note. A move that is seen to fail, or that leaves the space somewhere " +
    "other than the target, is reported as an error; " +
    "one that fails at once usually shows as in_progress, which the note covers.",
  inputSchema: z.object({
    space_id: z.uuid().describe("The space to move (UUID), from list_spaces"),
    target_space_id: z
      .uuid()
      .describe("The space to move it into (UUID), from list_spaces; it becomes the new parent"),
    user_approved: userApprovedSchema,
  }),
  annotations: {
    readOnlyHint: false,
    // People with access through the old parent spaces lose it.
    destructiveHint: true,
    // A second call while the first move is still queued queues a second move.
    idempotentHint: false,
    openWorldHint: true,
  },
};

export type MoveSpaceArgs = z.infer<typeof moveSpaceConfig.inputSchema>;

const IN_PROGRESS_NOTE =
  "Contractbook is still moving the space, or the move is still waiting in its queue. " +
  "Until list_spaces shows the space inside the target, don't move documents into or out of the space, " +
  "rename it or create sub-spaces in it, and don't delete or move the target. " +
  "The tools can't always tell that a move is under way, so they won't always stop you. " +
  "Don't call move_space for the space again meanwhile, as that queues a second move. " +
  "If it still isn't there after a few minutes, tell the user the move may have failed; " +
  "the usual cause is a sub-space with the same name in the target, possibly one you can't see.";

export function moveSpaceHandler(client: ContractbookClient, appUrl: string) {
  return async (args: MoveSpaceArgs, ctx?: ServerContext) => {
    const cancelled = ctx?.mcpReq?.signal;
    if (sameId(args.space_id, args.target_space_id)) {
      return errorText("A space cannot be moved into itself.");
    }
    try {
      const {
        spaces: [space],
        problem,
      } = await checkSpaces(
        client,
        [args.space_id, args.target_space_id],
        args.user_approved,
        cancelled,
      );
      if (problem) {
        return errorText(problem);
      }

      const result = (status: string, parentId: string | null | undefined, note?: string) =>
        jsonResult({
          status,
          space: {
            id: args.space_id,
            name: space.name,
            url: spaceUrl(appUrl, args.space_id),
            parent_id: parentId ?? null,
          },
          ...(note ? { note } : {}),
        });

      if (sameId(space.parent_id, args.target_space_id)) {
        return result("already_there", space.parent_id);
      }

      // The background move gives up when the name is taken, and an API client never hears of it.
      const siblings = await client.listChildSpaces(args.target_space_id, cancelled);
      if (siblings.some((sibling) => sibling.name === space.name)) {
        return errorText(
          `The target space already has a sub-space called ${quoted(space.name)}. ` +
            "Rename one of the two with rename_space, then move again.",
        );
      }

      try {
        await client.moveSpace(args.space_id, args.target_space_id, cancelled);
      } catch (error) {
        if (!mayHaveHappened(error)) {
          throw error;
        }
        return errorText(
          `${errorMessage(error)}. Contractbook may or may not have started the move. ` +
            "Check with list_spaces whether the space is in the target before trying again.",
        );
      }
      const outcome = await waitForMove(client, args, space.parent_id ?? null, cancelled);
      if (outcome.status === "elsewhere") {
        const place = outcome.parentId
          ? `inside the space ${outcome.parentId}`
          : "at the top level";
        return errorText(
          `The space did not end up in the target: it is now ${place}. ` +
            "Someone else may have moved it, or deleted the target space while the move waited. " +
            "Check with list_spaces and tell the user.",
        );
      }
      if (outcome.status === "failed") {
        return errorText(
          "The move seems to have failed: Contractbook worked on the space, and it is still in its old place. " +
            "The usual cause is a sub-space with the same name in the target space, possibly one you can't see. " +
            "Someone moving a space above it at the same time looks the same, and then this move can still happen, " +
            "so check with list_spaces in a minute before trying again.",
        );
      }
      return outcome.status === "moved"
        ? result("moved", outcome.parentId)
        : result("in_progress", outcome.parentId, IN_PROGRESS_NOTE);
    } catch (error) {
      return errorResult(error, {
        performer_not_authorized:
          "You need the manage permission on both the space and the target space.",
        // The API answers a bare 400 for a move into the space itself, into its current parent,
        // or into its own sub-spaces. The checks above rule out the first two.
        "400": "A space cannot be moved into one of its own sub-spaces.",
        "404": "The space or the target space doesn't exist or you don't have access to it.",
      });
    }
  };
}

interface MoveOutcome {
  status: "moved" | "elsewhere" | "failed" | "in_progress";
  /** Where the space was at the last successful check. */
  parentId: string | null;
}

async function waitForMove(
  client: ContractbookClient,
  args: MoveSpaceArgs,
  oldParentId: string | null,
  cancelled: AbortSignal | undefined,
): Promise<MoveOutcome> {
  let parentId = oldParentId;
  const deadline = new AbortController();
  const timer = setTimeout(
    () => deadline.abort(new DOMException("Stopped waiting for the move", "TimeoutError")),
    MOVE_WAIT_MS,
  );
  const signal = cancelled ? AbortSignal.any([cancelled, deadline.signal]) : deadline.signal;
  // The job flags the space while it works and clears the flag when it is done. Seeing the flag
  // cleared with the space still in its old place most likely means the job gave up; a move of a
  // space above it flags and clears it too.
  let started = false;
  try {
    for (const delay of MOVE_CHECK_DELAYS_MS) {
      await sleep(delay, signal);
      let space: Space;
      try {
        space = await client.getSpace(args.space_id, signal);
      } catch (error) {
        if (signal.aborted) {
          throw error;
        }
        // The move itself was accepted; a failed check only means it cannot be confirmed yet.
        continue;
      }
      parentId = space.parent_id ?? null;
      if (sameId(parentId, args.target_space_id)) {
        return { status: "moved", parentId };
      }
      // The job moves the space in one transaction, so any other place is someone else's doing.
      if (parentId !== oldParentId && !sameId(parentId, oldParentId)) {
        return { status: "elsewhere", parentId };
      }
      if (space.is_being_moved) {
        started = true;
      } else if (started) {
        return { status: "failed", parentId };
      }
    }
  } catch (error) {
    if (cancelled?.aborted) {
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }
  return { status: "in_progress", parentId };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
