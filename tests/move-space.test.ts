import type { ServerContext } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MOVE_CHECK_DELAYS_MS,
  MOVE_WAIT_MS,
  type MoveSpaceArgs,
  moveSpaceHandler,
} from "../src/tools/move-space.js";
import { fakeFetch, type Route } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";
import {
  ancestorsRoute,
  childrenRoute,
  currentUserRoute,
  otherCompanyId,
  spaceRoute,
} from "./helpers/spaces.js";

const appUrl = "https://app.test";
const spaceId = "0d0c9a53-3c0b-4c57-8f0a-2b8f4f1f7a22";
const oldParentId = "a7c1b7b8-1a44-4f43-8a39-93a1a36d7b44";
const targetId = "6b1f0a0e-5d1c-4a59-9a55-0f8f5f0e3c11";
const rootId = "11111111-2222-4333-8444-555555555555";
const args = { space_id: spaceId, target_space_id: targetId };

/** The space to move, as the API returns it: a sub-space has a root_id, here its parent. */
function space(parentId: string | null, isBeingMoved = false): Route {
  return spaceRoute(spaceId, {
    name: "NDAs",
    parent_id: parentId,
    root_id: parentId,
    is_being_moved: isBeingMoved,
  });
}

/** The check of the spaces above the space: only its parent, a space of the caller's company. */
function spacesAbove(parentId: string): Route[] {
  return [
    ancestorsRoute(spaceId, [
      { id: parentId, name: "Clients" },
      { id: spaceId, name: "NDAs" },
    ]),
    childrenRoute(parentId, "own"),
  ];
}

const target = spaceRoute(targetId, { name: "Legal" });

function targetChildren(names: string[], id = targetId): Route {
  return {
    method: "GET",
    path: `/workspaces/${id}/children`,
    response: names.map((name, index) => ({ id: `child-${index}`, name, type: "document" })),
  };
}

const moveAccepted: Route = { method: "POST", path: "/workspaces/move", status: 204 };

/** Everything up to and including the accepted move. */
const startMove: Route[] = [
  space(oldParentId),
  target,
  currentUserRoute(),
  ...spacesAbove(oldParentId),
  targetChildren(["Leases"]),
  moveAccepted,
];

async function run(routes: Route[], input: MoveSpaceArgs = args, ctx?: ServerContext) {
  const fake = fakeFetch(routes);
  const pending = moveSpaceHandler(makeClient(fake.fetchImpl), appUrl)(input, ctx);
  await vi.runAllTimersAsync();
  return { ...fake, result: await pending };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("moveSpaceHandler", () => {
  it("starts the move and confirms it once the space sits in the target", async () => {
    const { requests, unused, result } = await run([
      ...startMove,
      space(oldParentId, true),
      space(targetId),
    ]);

    const move = requests.find((request) => request.method === "POST");
    expect(JSON.parse(move?.body as string)).toEqual({
      workspace_id: spaceId,
      target_workspace_id: targetId,
    });
    expect(unused).toHaveLength(0);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({
      status: "moved",
      space: {
        id: spaceId,
        name: "NDAs",
        url: `https://app.test/documents/view/workspace/${spaceId}`,
        parent_id: targetId,
      },
    });
  });

  it("reports a failure when the move stops with the space still in its old place", async () => {
    const { unused, result } = await run([
      ...startMove,
      space(oldParentId, true),
      space(oldParentId, false),
    ]);

    expect(unused).toHaveLength(0);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("The move seems to have failed");
    expect(result.content[0].text).toContain("check with list_spaces in a minute");
  });

  it("says where the space is when it ends up somewhere other than the target", async () => {
    const elsewhereId = "e5f60718-293a-44b5-86c7-d8e9f0a1b2c3";
    const topLevel = await run([...startMove, space(oldParentId, true), space(null)]);
    const inside = await run([...startMove, space(elsewhereId)]);

    expect(topLevel.result.isError).toBe(true);
    expect(topLevel.result.content[0].text).toContain("it is now at the top level");
    expect(inside.result.isError).toBe(true);
    expect(inside.result.content[0].text).toContain(`it is now inside the space ${elsewhereId}`);
  });

  it("reports in_progress, with the current parent and a note, when the move is still running", async () => {
    const polls = MOVE_CHECK_DELAYS_MS.map(() => space(oldParentId, true));
    const { unused, result } = await run([...startMove, ...polls]);

    expect(unused).toHaveLength(0);
    expect(result.isError).toBeUndefined();
    const body = JSON.parse(result.content[0].text);
    expect(body.status).toBe("in_progress");
    expect(body.space.parent_id).toBe(oldParentId);
    expect(body.note).toContain("don't move documents into or out of the space");
    expect(body.note).toContain("don't delete or move the target");
  });

  it("waits for a move that has not started at the first check", async () => {
    const { result } = await run([...startMove, space(oldParentId), space(targetId)]);

    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("reports in_progress when the job is never seen working", async () => {
    const polls = MOVE_CHECK_DELAYS_MS.map(() => space(oldParentId));
    const { unused, result } = await run([...startMove, ...polls]);

    expect(unused).toHaveLength(0);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text).status).toBe("in_progress");
  });

  it("confirms a move into a target given in upper case", async () => {
    const upper = targetId.toUpperCase();
    const { unused, result } = await run(
      [
        space(oldParentId),
        spaceRoute(upper),
        currentUserRoute(),
        ...spacesAbove(oldParentId),
        targetChildren(["Leases"], upper),
        moveAccepted,
        space(targetId),
      ],
      { space_id: spaceId, target_space_id: upper },
    );

    expect(unused).toHaveLength(0);
    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("keeps checking after a check fails", async () => {
    const { result } = await run([
      ...startMove,
      { method: "GET", path: `/workspaces/${spaceId}`, status: 500, response: {} },
      space(targetId),
    ]);

    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("stops waiting for a check that hangs", async () => {
    const { requests, result } = await run([
      ...startMove,
      { method: "GET", path: `/workspaces/${spaceId}`, hang: true },
    ]);

    expect(requests.at(-1)?.signal?.aborted).toBe(true);
    expect(JSON.parse(result.content[0].text).status).toBe("in_progress");
  });

  it(`stops waiting ${MOVE_WAIT_MS}ms after the move was accepted`, async () => {
    const fake = fakeFetch([
      ...startMove,
      { method: "GET", path: `/workspaces/${spaceId}`, hang: true },
    ]);
    let settled = false;
    const pending = moveSpaceHandler(
      makeClient(fake.fetchImpl),
      appUrl,
    )(args).then((result) => {
      settled = true;
      return result;
    });

    await vi.advanceTimersByTimeAsync(MOVE_WAIT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect(JSON.parse((await pending).content[0].text).status).toBe("in_progress");
  });

  it("stops checking when the call is cancelled", async () => {
    const cancellation = new AbortController();
    const fake = fakeFetch([
      ...startMove,
      { method: "GET", path: `/workspaces/${spaceId}`, hang: true },
    ]);
    const pending = moveSpaceHandler(makeClient(fake.fetchImpl), appUrl)(args, {
      mcpReq: { signal: cancellation.signal },
    } as unknown as ServerContext);
    await vi.advanceTimersByTimeAsync(MOVE_CHECK_DELAYS_MS[0]);
    cancellation.abort();

    const result = await pending;

    expect(fake.requests).toHaveLength(startMove.length + 1);
    expect(fake.requests.at(-1)?.signal?.aborted).toBe(true);
    expect(result.isError).toBe(true);
  });

  it("does nothing when the space is already in the target, whatever the id's case", async () => {
    const { requests, result } = await run(
      [
        space(targetId),
        spaceRoute(targetId.toUpperCase()),
        currentUserRoute(),
        ...spacesAbove(targetId),
      ],
      { space_id: spaceId, target_space_id: targetId.toUpperCase() },
    );

    expect(requests).toHaveLength(5);
    expect(JSON.parse(result.content[0].text).status).toBe("already_there");
  });

  it("refuses when the target already has a sub-space of the same name", async () => {
    const { requests, result } = await run([
      space(oldParentId),
      target,
      currentUserRoute(),
      ...spacesAbove(oldParentId),
      targetChildren(["Leases", "NDAs"]),
    ]);

    expect(requests).toHaveLength(6);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('already has a sub-space called "NDAs"');
  });

  it("refuses a space that is already being moved", async () => {
    const { requests, result } = await run([space(oldParentId, true), target, currentUserRoute()]);

    expect(requests).toHaveLength(3);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"NDAs", or a space it is in, is being moved');
  });

  it("asks for approval before moving another company's space", async () => {
    const { result } = await run([
      spaceRoute(spaceId, { name: "Partner", company_id: otherCompanyId }),
      target,
      currentUserRoute(),
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Partner" belongs to another company');
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("moves spaces of a user without a company", async () => {
    const { result } = await run([
      spaceRoute(spaceId, { parent_id: oldParentId, root_id: oldParentId, company_id: null }),
      spaceRoute(targetId, { company_id: null }),
      currentUserRoute(null),
      ...spacesAbove(oldParentId),
      targetChildren([]),
      moveAccepted,
      spaceRoute(spaceId, { parent_id: targetId, company_id: null }),
    ]);

    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("asks for approval for a target inside another company's space", async () => {
    const { requests, result } = await run([
      space(oldParentId),
      spaceRoute(targetId, { name: "Inbox", root_id: rootId }),
      currentUserRoute(),
      spacesAbove(oldParentId)[0],
      ancestorsRoute(targetId, [
        { id: rootId, name: "Partner" },
        { id: targetId, name: "Inbox" },
      ]),
      childrenRoute(oldParentId, "own"),
      childrenRoute(rootId, "hidden"),
    ]);

    expect(requests.map((request) => request.method)).not.toContain("POST");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Inbox" is inside "Partner"');
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("asks for approval to move a space out of another company's space", async () => {
    const { requests, result } = await run([
      spaceRoute(spaceId, { name: "NDAs", parent_id: rootId, root_id: rootId }),
      target,
      currentUserRoute(),
      ancestorsRoute(spaceId, [
        { id: rootId, name: "Deal room" },
        { id: spaceId, name: "NDAs" },
      ]),
      childrenRoute(rootId, "other"),
    ]);

    expect(requests.map((request) => request.method)).not.toContain("POST");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"NDAs" is inside "Deal room"');
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("moves a space out of another company's space once the user approved", async () => {
    const { unused, result } = await run(
      [
        spaceRoute(spaceId, { name: "NDAs", parent_id: rootId, root_id: rootId }),
        target,
        currentUserRoute(),
        targetChildren([]),
        moveAccepted,
        space(targetId),
      ],
      { ...args, user_approved: true },
    );

    expect(unused).toHaveLength(0);
    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("moves into a sub-space of the user's own company", async () => {
    const { unused, result } = await run([
      space(oldParentId),
      spaceRoute(targetId, { name: "Legal", root_id: rootId }),
      currentUserRoute(),
      spacesAbove(oldParentId)[0],
      ancestorsRoute(targetId, [
        { id: rootId, name: "Company" },
        { id: targetId, name: "Legal" },
      ]),
      childrenRoute(oldParentId, "own"),
      childrenRoute(rootId, "own"),
      targetChildren([]),
      moveAccepted,
      space(targetId),
    ]);

    expect(unused).toHaveLength(0);
    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("checks a space above both spaces once", async () => {
    const { unused, result } = await run([
      spaceRoute(spaceId, { name: "NDAs", parent_id: oldParentId, root_id: rootId }),
      spaceRoute(targetId, { name: "Legal", parent_id: rootId, root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(spaceId, [
        { id: rootId, name: "Company" },
        { id: oldParentId, name: "Clients" },
        { id: spaceId, name: "NDAs" },
      ]),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Company" },
        { id: targetId, name: "Legal" },
      ]),
      childrenRoute(rootId, "own"),
      childrenRoute(oldParentId, "own"),
      targetChildren([]),
      moveAccepted,
      space(targetId),
    ]);

    expect(unused).toHaveLength(0);
    expect(JSON.parse(result.content[0].text).status).toBe("moved");
  });

  it("says the move may have started when the request fails on the way back", async () => {
    const { result } = await run([
      ...startMove.slice(0, -1),
      {
        method: "POST",
        path: "/workspaces/move",
        status: 503,
        body: "Service Unavailable",
        contentType: "text/plain",
      },
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 503");
    expect(result.content[0].text).toContain("may or may not have started the move");
  });

  it("says the move may have started when the connection drops", async () => {
    const fake = fakeFetch(startMove.slice(0, -1));
    const fetchImpl = ((url: URL, init: RequestInit & { method: string }) =>
      url.pathname === "/workspaces/move"
        ? Promise.reject(new TypeError("fetch failed"))
        : fake.fetchImpl(url, init)) as typeof fetch;

    const result = await moveSpaceHandler(makeClient(fetchImpl), appUrl)(args);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("fetch failed");
    expect(result.content[0].text).toContain("may or may not have started the move");
  });

  it("refuses a target that is being moved", async () => {
    const { result } = await run([
      space(oldParentId),
      spaceRoute(targetId, { name: "Legal", is_being_moved: true }),
      currentUserRoute(),
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Legal", or a space it is in, is being moved');
  });

  it("refuses a template space as the target", async () => {
    const { result } = await run([
      space(oldParentId),
      spaceRoute(targetId, { type: "template" }),
      currentUserRoute(),
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("space for templates");
  });

  it("asks for approval for a target that belongs to another company", async () => {
    const { requests, result } = await run([
      space(oldParentId),
      spaceRoute(targetId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
    ]);

    expect(requests).toHaveLength(3);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Partner" belongs to another company');
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("refuses to move a space into itself without calling the API", async () => {
    const { result } = await run([], { space_id: spaceId, target_space_id: spaceId.toUpperCase() });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("A space cannot be moved into itself.");
  });

  it("explains a move into one of the space's own sub-spaces", async () => {
    const { result } = await run([
      ...startMove.slice(0, -1),
      {
        method: "POST",
        path: "/workspaces/move",
        status: 400,
        response: { error: { type: "bad request" } },
      },
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 400");
    expect(result.content[0].text).toContain("own sub-spaces");
  });

  it("explains a missing manage permission", async () => {
    const { result } = await run([
      ...startMove.slice(0, -1),
      {
        method: "POST",
        path: "/workspaces/move",
        status: 422,
        response: { error: { type: "unprocessable_entity", message: "performer_not_authorized" } },
      },
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("manage permission on both");
  });

  it("explains a space the user cannot see", async () => {
    const { result } = await run([
      {
        method: "GET",
        path: `/workspaces/${spaceId}`,
        status: 404,
        response: { error: { type: "resource not found" } },
      },
      target,
      currentUserRoute(),
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("doesn't exist or you don't have access");
  });
});
