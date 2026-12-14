import { describe, expect, it } from "vitest";

import { createSpaceConfig, createSpaceHandler } from "../src/tools/create-space.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";
import {
  ancestorsRoute,
  childrenRoute,
  currentUserRoute,
  otherCompanyId,
  spaceRoute,
} from "./helpers/spaces.js";

const appUrl = "https://app.test";
const parentId = "6b1f0a0e-5d1c-4a59-9a55-0f8f5f0e3c11";
const spaceId = "0d0c9a53-3c0b-4c57-8f0a-2b8f4f1f7a22";

describe("createSpaceConfig", () => {
  it("rejects a blank name", () => {
    expect(() => createSpaceConfig.inputSchema.parse({ name: "   " })).toThrow();
  });

  it("rejects a parent id that is not a UUID", () => {
    expect(() =>
      createSpaceConfig.inputSchema.parse({ name: "NDAs", parent_space_id: "../user" }),
    ).toThrow();
  });
});

describe("createSpaceHandler", () => {
  it("creates a top-level document space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      {
        method: "POST",
        path: "/workspaces",
        status: 201,
        response: { id: spaceId, name: "Legal", type: "document", permissions: [] },
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "Legal" });

    expect(requests[0].headers.authorization).toBe("Bearer test-key");
    expect(requests[0].headers["content-type"]).toBe("application/json");
    expect(JSON.parse(requests[0].body as string)).toEqual({
      workspace: { name: "Legal", type: "document" },
    });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({
      space: {
        id: spaceId,
        name: "Legal",
        url: `https://app.test/documents/view/workspace/${spaceId}`,
        parent_id: null,
      },
    });
  });

  it("checks the parent, then creates a sub-space inside it", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(parentId, { name: "Legal" }),
      currentUserRoute(),
      {
        method: "POST",
        path: "/workspaces",
        status: 201,
        response: { id: spaceId, name: "NDAs", type: "document", parent_id: parentId },
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(JSON.parse(requests[2].body as string)).toEqual({
      workspace: { name: "NDAs", type: "document", parent_workspace_id: parentId },
    });
    expect(JSON.parse(result.content[0].text).space.parent_id).toBe(parentId);
  });

  it("refuses a parent that is being moved", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(parentId, { name: "Legal", is_being_moved: true }),
      currentUserRoute(),
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(
      '"Legal", or a space it is in, is being moved right now',
    );
    expect(requests.map((request) => request.method)).toEqual(["GET", "GET"]);
  });

  it("refuses a parent that is a template space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(parentId, { type: "template" }),
      currentUserRoute(),
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("space for templates");
    expect(requests.map((request) => request.method)).toEqual(["GET", "GET"]);
  });

  it("asks for approval before creating a sub-space in another company's space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(parentId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Partner" belongs to another company');
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests).toHaveLength(2);
  });

  it("asks for approval for a parent inside another company's space", async () => {
    const rootId = "11111111-2222-4333-8444-555555555555";
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(parentId, { name: "Inbox", root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(parentId, [
        { id: rootId, name: "Deal room" },
        { id: parentId, name: "Inbox" },
      ]),
      childrenRoute(rootId, "hidden"),
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Inbox" is inside "Deal room"');
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests.map((request) => request.method)).not.toContain("POST");
  });

  it("creates a sub-space in another company's space once the user approved", async () => {
    const { fetchImpl, requests, unused } = fakeFetch([
      spaceRoute(parentId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
      {
        method: "POST",
        path: "/workspaces",
        status: 201,
        response: { id: spaceId, name: "NDAs", type: "document", parent_id: parentId },
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId, user_approved: true });

    expect(result.isError).toBeUndefined();
    expect(unused).toHaveLength(0);
    expect(JSON.parse(requests[2].body as string)).not.toHaveProperty("user_approved");
  });

  it("creates a sub-space for a user without a company", async () => {
    const { fetchImpl, unused } = fakeFetch([
      spaceRoute(parentId, { company_id: null }),
      currentUserRoute(null),
      {
        method: "POST",
        path: "/workspaces",
        status: 201,
        response: { id: spaceId, name: "NDAs", type: "document", parent_id: parentId },
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBeUndefined();
    expect(unused).toHaveLength(0);
  });

  it("says the space may have been created when the request fails on the way back", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "POST",
        path: "/workspaces",
        status: 504,
        body: "Gateway Timeout",
        contentType: "text/plain",
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 504");
    expect(result.content[0].text).toContain("may or may not have been created");
  });

  it("explains a name that is already taken", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "POST",
        path: "/workspaces",
        status: 400,
        response: { error: { type: "bad request", message: "workspace_already_taken" } },
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "Legal" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 400");
    expect(result.content[0].text).toContain("already have a space with this name");
  });

  it("explains a parent the user cannot manage", async () => {
    const { fetchImpl } = fakeFetch([
      spaceRoute(parentId),
      currentUserRoute(),
      {
        method: "POST",
        path: "/workspaces",
        status: 422,
        response: { error: { type: "unprocessable_entity", message: "performer_not_authorized" } },
      },
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("manage permission on the parent space");
  });

  it("explains a parent that doesn't exist", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "GET",
        path: `/workspaces/${parentId}`,
        status: 404,
        response: { error: { type: "resource not found" } },
      },
      currentUserRoute(),
    ]);
    const handler = createSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ name: "NDAs", parent_space_id: parentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("parent space doesn't exist");
  });
});
