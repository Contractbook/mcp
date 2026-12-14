import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_DOCUMENTS_PER_MOVE,
  moveDocumentsConfig,
  moveDocumentsHandler,
} from "../src/tools/move-documents.js";
import { fakeFetch, type Route } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";
import {
  ancestorsRoute,
  childrenRoute,
  companyId,
  currentUserRoute,
  otherCompanyId,
  spaceRoute,
} from "./helpers/spaces.js";

const appUrl = "https://app.test";
const targetId = "0d0c9a53-3c0b-4c57-8f0a-2b8f4f1f7a22";
const rootId = "11111111-2222-4333-8444-555555555555";
const firstId = "5b7f3f6e-2c53-4b0a-9a0d-3d3c1c2b1a01";
const secondId = "9e2d4c1a-8f37-4e6b-b1c5-7a6f5e4d3c02";

const target = spaceRoute(targetId, { name: "Legal" });

/** The checks on a top-level target of the caller's company. */
const checks: Route[] = [target, currentUserRoute()];

const moved: Route = { method: "POST", path: "/workspaces/documents/move", status: 204 };

function moveFails(status: number, error: object): Route {
  return { method: "POST", path: "/workspaces/documents/move", status, response: { error } };
}

async function run(routes: Route[], documentIds = [firstId], fetchOverride?: typeof fetch) {
  const fake = fakeFetch(routes);
  const handler = moveDocumentsHandler(makeClient(fetchOverride ?? fake.fetchImpl), appUrl);
  return {
    ...fake,
    result: await handler({ document_ids: documentIds, target_space_id: targetId }),
  };
}

describe("moveDocumentsConfig", () => {
  it("requires at least one document", () => {
    expect(() =>
      moveDocumentsConfig.inputSchema.parse({ document_ids: [], target_space_id: targetId }),
    ).toThrow();
  });

  it(`takes at most ${MAX_DOCUMENTS_PER_MOVE} documents`, () => {
    const ids = (count: number) => Array.from({ length: count }, () => firstId);
    expect(() =>
      moveDocumentsConfig.inputSchema.parse({
        document_ids: ids(MAX_DOCUMENTS_PER_MOVE),
        target_space_id: targetId,
      }),
    ).not.toThrow();
    expect(() =>
      moveDocumentsConfig.inputSchema.parse({
        document_ids: ids(MAX_DOCUMENTS_PER_MOVE + 1),
        target_space_id: targetId,
      }),
    ).toThrow();
  });

  it("rejects ids that are not UUIDs", () => {
    expect(() =>
      moveDocumentsConfig.inputSchema.parse({ document_ids: ["doc-1"], target_space_id: targetId }),
    ).toThrow();
    expect(() =>
      moveDocumentsConfig.inputSchema.parse({
        document_ids: [firstId],
        target_space_id: "../user",
      }),
    ).toThrow();
  });
});

describe("moveDocumentsHandler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("checks the target, then moves the documents into it", async () => {
    const { requests, unused, result } = await run([...checks, moved], [firstId, secondId]);

    expect(unused).toHaveLength(0);
    const move = requests.at(-1);
    expect(move?.headers.authorization).toBe("Bearer test-key");
    expect(move?.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(move?.body as string)).toEqual({
      document_ids: [firstId, secondId],
      workspace_id: targetId,
    });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({
      moved_document_ids: [firstId, secondId],
      space: {
        id: targetId,
        name: "Legal",
        url: `https://app.test/documents/view/workspace/${targetId}`,
      },
    });
  });

  it("sends a repeated document id only once, whatever its case", async () => {
    const { requests } = await run([...checks, moved], [firstId, secondId, firstId.toUpperCase()]);

    expect(JSON.parse(requests.at(-1)?.body as string).document_ids).toEqual([firstId, secondId]);
  });

  it("moves documents for a user without a company", async () => {
    const { unused, result } = await run([
      spaceRoute(targetId, { company_id: null }),
      currentUserRoute(null),
      moved,
    ]);

    expect(unused).toHaveLength(0);
    expect(result.isError).toBeUndefined();
  });

  it("refuses a target that is being moved", async () => {
    const { requests, result } = await run([
      spaceRoute(targetId, { name: "Acme", is_being_moved: true }),
      currentUserRoute(),
    ]);

    expect(requests).toHaveLength(2);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(
      'Nothing was moved. The space "Acme", or a space it is in, is being moved',
    );
  });

  it("refuses a template space as the target", async () => {
    const { result } = await run([spaceRoute(targetId, { type: "template" }), currentUserRoute()]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("space for templates");
  });

  it("asks for approval before moving documents into another company's space", async () => {
    const { requests, result } = await run([
      spaceRoute(targetId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
    ]);

    expect(requests).toHaveLength(2);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Partner" belongs to another company');
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("asks for approval for a target inside another company's space, even one the user can't see", async () => {
    const dealRoomId = "c3d4e5f6-0718-4293-a4b5-c6d7e8f90a1b";
    const { requests, result } = await run([
      spaceRoute(targetId, { name: "Inbox", root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Partner" },
        { id: dealRoomId, name: "Deal room" },
        { id: targetId, name: "Inbox" },
      ]),
      childrenRoute(rootId, "hidden"),
      childrenRoute(dealRoomId, "hidden"),
    ]);

    expect(requests.map((request) => request.method)).not.toContain("POST");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(
      'Nothing was moved. The space "Inbox" is inside "Partner", which belongs to another company',
    );
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("asks for approval for a target with another company's space anywhere above it", async () => {
    const partnerId = "c3d4e5f6-0718-4293-a4b5-c6d7e8f90a1b";
    const parentId = "d4e5f607-1829-43a4-b5c6-d7e8f90a1b2c";
    const { result } = await run([
      spaceRoute(targetId, { name: "Inbox", root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Company" },
        { id: partnerId, name: "Partner's room" },
        { id: parentId, name: "Ours again" },
        { id: targetId, name: "Inbox" },
      ]),
      childrenRoute(rootId, "own"),
      childrenRoute(partnerId, "other"),
      childrenRoute(parentId, "own"),
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('is inside "Partner\'s room"');
    expect(result.content[0].text).toContain("user_approved: true");
  });

  it("asks for approval when the API hides the spaces above the target", async () => {
    // What a user whose company membership isn't active yet gets for a sub-space they created.
    const routes = [
      spaceRoute(targetId, { name: "Inbox", company_id: null, root_id: rootId }),
      currentUserRoute(null),
      ancestorsRoute(targetId, [{ id: targetId, name: "Inbox" }]),
    ];
    const asked = await run(routes);

    expect(asked.requests.map((request) => request.method)).not.toContain("POST");
    expect(asked.result.isError).toBe(true);
    expect(asked.result.content[0].text).toContain(
      'Nothing was moved. The space "Inbox" is inside a space you can\'t see, which may belong to another company',
    );
    expect(asked.result.content[0].text).toContain("user_approved: true");

    const fake = fakeFetch([...routes.slice(0, 2), moved]);
    const approved = await moveDocumentsHandler(
      makeClient(fake.fetchImpl),
      appUrl,
    )({
      document_ids: [firstId],
      target_space_id: targetId,
      user_approved: true,
    });

    expect(approved.isError).toBeUndefined();
    expect(fake.unused).toHaveLength(0);
  });

  it("moves documents into another company's space once the user approved", async () => {
    const fake = fakeFetch([
      spaceRoute(targetId, { name: "Deal room", company_id: otherCompanyId, root_id: rootId }),
      currentUserRoute(),
      moved,
    ]);
    const handler = moveDocumentsHandler(makeClient(fake.fetchImpl), appUrl);

    const result = await handler({
      document_ids: [firstId],
      target_space_id: targetId,
      user_approved: true,
    });

    expect(result.isError).toBeUndefined();
    expect(fake.unused).toHaveLength(0);
    expect(JSON.parse(fake.requests.at(-1)?.body as string)).toEqual({
      document_ids: [firstId],
      workspace_id: targetId,
    });
  });

  it("reads the company of the spaces above from the API when it says", async () => {
    const parentId = "d4e5f607-1829-43a4-b5c6-d7e8f90a1b2c";
    const own = await run([
      spaceRoute(targetId, { root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Company", company_id: companyId },
        { id: parentId, name: "Legal", company_id: companyId },
        { id: targetId, name: "NDAs", company_id: companyId },
      ]),
      moved,
    ]);
    const foreign = await run([
      spaceRoute(targetId, { name: "Inbox", root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Partner", company_id: otherCompanyId },
        { id: targetId, name: "Inbox", company_id: companyId },
      ]),
    ]);

    expect(own.unused).toHaveLength(0);
    expect(own.result.isError).toBeUndefined();
    expect(foreign.requests.map((request) => request.url.pathname)).not.toContain(
      `/workspaces/${rootId}/children`,
    );
    expect(foreign.result.content[0].text).toContain('"Inbox" is inside "Partner"');
  });

  it("moves into a sub-space of the user's own company, however deep", async () => {
    const parentId = "d4e5f607-1829-43a4-b5c6-d7e8f90a1b2c";
    const { unused, result } = await run([
      spaceRoute(targetId, { root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Company" },
        { id: parentId, name: "Legal" },
        { id: targetId, name: "NDAs" },
      ]),
      childrenRoute(rootId, "own"),
      childrenRoute(parentId, "own"),
      moved,
    ]);

    expect(unused).toHaveLength(0);
    expect(result.isError).toBeUndefined();
  });

  it("says nothing was moved when a space above the target can't be checked", async () => {
    const { requests, result } = await run([
      spaceRoute(targetId, { root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(targetId, [
        { id: rootId, name: "Company" },
        { id: targetId, name: "NDAs" },
      ]),
      { method: "GET", path: `/workspaces/${rootId}/children`, status: 500, response: {} },
    ]);

    expect(requests.map((request) => request.method)).not.toContain("POST");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Nothing was moved. HTTP 500");
  });

  it("asks for the caller's company once every five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fake = fakeFetch([...checks, moved, target, moved, ...checks, moved]);
    const handler = moveDocumentsHandler(makeClient(fake.fetchImpl), appUrl);
    const move = () => handler({ document_ids: [firstId], target_space_id: targetId });

    await move();
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    await move();
    vi.advanceTimersByTime(1);
    await move();

    expect(fake.unused).toHaveLength(0);
    expect(fake.requests.filter((request) => request.url.pathname === "/user")).toHaveLength(2);
  });

  it("says nothing was moved when the target can't be checked", async () => {
    const notFound = await run([
      {
        method: "GET",
        path: `/workspaces/${targetId}`,
        status: 404,
        response: { error: { type: "resource not found" } },
      },
      currentUserRoute(),
    ]);
    const broken = await run([
      target,
      { method: "GET", path: "/user", status: 500, body: "boom", contentType: "text/plain" },
    ]);

    expect(notFound.result.isError).toBe(true);
    expect(notFound.result.content[0].text).toContain(
      'Nothing was moved. HTTP 404: {"error":{"type":"resource not found"}}. The target space doesn\'t exist',
    );
    expect(broken.result.isError).toBe(true);
    expect(broken.result.content[0].text).toBe("Nothing was moved. HTTP 500: boom");
  });

  it("tells a missing permission on the space from one on a document", async () => {
    const space = await run([...checks, moveFails(403, { type: "workspace_permission" })]);
    const document = await run([...checks, moveFails(403, { type: "forbidden" })]);

    expect(space.result.isError).toBe(true);
    expect(space.result.content[0].text).toContain("on the target space");
    expect(document.result.isError).toBe(true);
    expect(document.result.content[0].text).toContain("at least one of the documents");
  });

  it("explains a move the API refuses because a space is being moved", async () => {
    const { result } = await run([
      ...checks,
      moveFails(422, { type: "unprocessable_entity", message: "workspace_is_being_moved" }),
    ]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Nothing was moved. HTTP 422");
    expect(result.content[0].text).toContain(
      "The target space, or a space one of the documents is in, is being moved right now",
    );
  });

  it("says nothing was moved when the API can't find a document or the space", async () => {
    const { result } = await run([...checks, moveFails(404, { type: "resource not found" })]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Nothing was moved. HTTP 404");
  });

  it("says nothing was moved when the API refuses the move without a known reason", async () => {
    const { result } = await run([...checks, moveFails(409, { type: "conflict" })]);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe(
      'Nothing was moved. HTTP 409: {"error":{"type":"conflict"}}',
    );
  });

  it("says the outcome is unknown when the move request gets no usable answer", async () => {
    const fake = fakeFetch(checks);
    const fetchImpl = ((url: URL, init: RequestInit & { method: string }) =>
      url.pathname === "/workspaces/documents/move"
        ? Promise.reject(new TypeError("fetch failed"))
        : fake.fetchImpl(url, init)) as typeof fetch;

    const dropped = await run([], [firstId], fetchImpl);
    const gateway = await run([
      ...checks,
      {
        method: "POST",
        path: "/workspaces/documents/move",
        status: 504,
        body: "Gateway Timeout",
        contentType: "text/plain",
      },
    ]);

    expect(dropped.result.content[0].text).toContain("fetch failed");
    expect(dropped.result.content[0].text).toContain("may or may not have been moved");
    expect(gateway.result.content[0].text).toContain("HTTP 504");
    expect(gateway.result.content[0].text).toContain("may or may not have been moved");
  });
});
