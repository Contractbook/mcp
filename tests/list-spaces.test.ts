import { describe, expect, it } from "vitest";

import {
  listSpacesConfig,
  listSpacesHandler,
  MAX_LISTED_SPACES,
} from "../src/tools/list-spaces.js";
import { fakeFetch, type Route } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const appUrl = "https://app.test";
const legalId = "6b1f0a0e-5d1c-4a59-9a55-0f8f5f0e3c11";
const ndaId = "0d0c9a53-3c0b-4c57-8f0a-2b8f4f1f7a22";

function topLevel(spaces: object[]): Route {
  return { method: "GET", path: "/workspaces/tree", response: spaces };
}

describe("listSpacesConfig", () => {
  it("accepts an empty input", () => {
    expect(listSpacesConfig.inputSchema.parse({})).toEqual({});
  });

  it("rejects a parent_space_id that is not a UUID", () => {
    expect(() => listSpacesConfig.inputSchema.parse({ parent_space_id: "legal" })).toThrow();
  });

  it("rejects an empty query", () => {
    expect(() => listSpacesConfig.inputSchema.parse({ query: "" })).toThrow();
    expect(() => listSpacesConfig.inputSchema.parse({ query: "   " })).toThrow();
  });
});

describe("listSpacesHandler", () => {
  it("lists the top-level document spaces by default", async () => {
    const { fetchImpl, requests } = fakeFetch([
      {
        method: "GET",
        path: "/workspaces/tree",
        response: [
          {
            id: legalId,
            name: "Legal",
            type: "document",
            has_children: true,
            children_count: 2,
            parent_id: null,
            created_by: "f3b0c3a4-7d62-4a0e-9d4b-6b7a52a1d933",
            inserted_at: "2026-01-01T00:00:00Z",
            is_external: false,
            allowed_permissions: ["manage", "manage_space_content", "view_space_content"],
          },
          {
            id: ndaId,
            name: "Partner contracts",
            type: "document",
            has_children: false,
            children_count: 0,
            parent_id: null,
            is_external: true,
            allowed_permissions: ["view_space_content"],
          },
        ],
      },
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({});

    expect(requests[0].headers.authorization).toBe("Bearer test-key");
    expect(requests[0].url.searchParams.get("type")).toBe("document");
    expect(JSON.parse(result.content[0].text)).toEqual({
      spaces: [
        {
          id: legalId,
          name: "Legal",
          url: `https://app.test/documents/view/workspace/${legalId}`,
          parent_id: null,
          sub_space_count: 2,
          permissions: ["manage", "manage_space_content", "view_space_content"],
        },
        {
          id: ndaId,
          name: "Partner contracts",
          url: `https://app.test/documents/view/workspace/${ndaId}`,
          parent_id: null,
          sub_space_count: 0,
          permissions: ["view_space_content"],
          shared_from_another_company: true,
        },
      ],
    });
  });

  it("lists the sub-spaces of a parent", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "GET",
        path: `/workspaces/${legalId}/children`,
        response: [
          {
            id: ndaId,
            name: "NDAs",
            type: "document",
            children_count: 0,
            parent_id: legalId,
            is_external: false,
            allowed_permissions: ["manage_space_content"],
          },
        ],
      },
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ parent_space_id: legalId });

    expect(JSON.parse(result.content[0].text).spaces).toEqual([
      {
        id: ndaId,
        name: "NDAs",
        url: `https://app.test/documents/view/workspace/${ndaId}`,
        parent_id: legalId,
        sub_space_count: 0,
        permissions: ["manage_space_content"],
      },
    ]);
  });

  it("searches document spaces by name and reports where each one sits", async () => {
    const rootId = "a7c1b7b8-1a44-4f43-8a39-93a1a36d7b44";
    const { fetchImpl, requests } = fakeFetch([
      {
        method: "POST",
        path: "/workspaces/search",
        response: [
          {
            id: ndaId,
            name: "NDAs",
            type: "document",
            ancestors: [
              { id: rootId, name: "Company" },
              { id: legalId, name: "Legal" },
            ],
            has_children: false,
            children_count: 0,
            allowed_permissions: ["manage_space_content"],
          },
          {
            id: rootId,
            name: "NDA archive",
            type: "document",
            ancestors: [],
            children_count: 1,
            allowed_permissions: ["manage"],
          },
        ],
      },
      topLevel([
        { id: rootId, name: "Company", type: "document", is_external: false },
        {
          id: "c3d4e5f6-0718-4293-a4b5-c6d7e8f90a1b",
          name: "Deal room",
          type: "document",
          is_external: true,
        },
      ]),
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ query: "nda" });

    expect(requests[0].headers["content-type"]).toBe("application/json");
    expect(JSON.parse(requests[0].body as string)).toEqual({
      type: "document",
      query: "nda",
      page_size: 100,
    });
    const [nested, topSpace] = JSON.parse(result.content[0].text).spaces;
    expect(nested.parent_id).toBe(legalId);
    expect(nested.path).toEqual(["Company", "Legal"]);
    expect(topSpace.parent_id).toBeNull();
    expect(topSpace.path).toEqual([]);
    expect(nested.shared_from_another_company).toBeUndefined();
    expect(topSpace.shared_from_another_company).toBeUndefined();
  });

  it("hides another company's spaces above the one it shares, and marks what is inside it", async () => {
    const otherRootId = "a7c1b7b8-1a44-4f43-8a39-93a1a36d7b44";
    const dealRoomId = "c3d4e5f6-0718-4293-a4b5-c6d7e8f90a1b";
    const { fetchImpl } = fakeFetch([
      {
        method: "POST",
        path: "/workspaces/search",
        response: [
          {
            id: ndaId,
            name: "NDAs",
            type: "document",
            ancestors: [
              { id: otherRootId, name: "Project Falcon" },
              { id: dealRoomId, name: "Deal room" },
            ],
          },
          {
            id: dealRoomId,
            name: "Deal room",
            type: "document",
            ancestors: [{ id: otherRootId, name: "Project Falcon" }],
          },
        ],
      },
      topLevel([{ id: dealRoomId, name: "Deal room", type: "document", is_external: true }]),
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ query: "d" });

    const [inside, shared] = JSON.parse(result.content[0].text).spaces;
    expect(inside).toMatchObject({
      parent_id: dealRoomId,
      path: ["Deal room"],
      shared_from_another_company: true,
    });
    expect(shared).toMatchObject({ parent_id: null, path: [], shared_from_another_company: true });
    expect(result.content[0].text).not.toContain("Project Falcon");
    expect(result.content[0].text).not.toContain(otherRootId);
  });

  it(`lists at most ${MAX_LISTED_SPACES} spaces and says when there are more`, async () => {
    const spaces = Array.from({ length: MAX_LISTED_SPACES + 1 }, (_, index) => ({
      id: `space-${index}`,
      name: `Space ${index}`,
      type: "document",
    }));
    const { fetchImpl } = fakeFetch([topLevel(spaces)]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const body = JSON.parse((await handler({})).content[0].text);

    expect(body.spaces).toHaveLength(MAX_LISTED_SPACES);
    expect(body.note).toContain(
      `Only the first ${MAX_LISTED_SPACES} of ${MAX_LISTED_SPACES + 1} spaces`,
    );
  });

  it("refuses query together with parent_space_id without calling the API", async () => {
    const { fetchImpl, requests } = fakeFetch([]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ query: "nda", parent_space_id: legalId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Pass either query or parent_space_id, not both.");
    expect(requests).toHaveLength(0);
  });

  it("leaves out template spaces", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "GET",
        path: `/workspaces/${legalId}/children`,
        response: [
          { id: ndaId, name: "NDAs", type: "document" },
          { id: "template-space", name: "Templates", type: "template" },
        ],
      },
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ parent_space_id: legalId });

    const body = JSON.parse(result.content[0].text);
    expect(body.spaces.map((space: { id: string }) => space.id)).toEqual([ndaId]);
    expect(body.note).toContain("Spaces for templates are left out");
  });

  it("says when a search may have more matches than it returns", async () => {
    const matches = Array.from({ length: 100 }, (_, index) => ({
      id: `space-${index}`,
      name: `NDA ${index}`,
      type: "document",
      ancestors: [],
    }));
    const { fetchImpl } = fakeFetch([
      { method: "POST", path: "/workspaces/search", response: matches },
      topLevel([]),
      { method: "POST", path: "/workspaces/search", response: matches.slice(0, 99) },
      topLevel([]),
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const full = JSON.parse((await handler({ query: "nda" })).content[0].text);
    const partial = JSON.parse((await handler({ query: "nda" })).content[0].text);

    expect(full.note).toContain("Only the first 100 matches");
    expect(partial.note).toBeUndefined();
  });

  it("explains a parent the user cannot see", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "GET",
        path: `/workspaces/${legalId}/children`,
        status: 404,
        response: { error: { type: "resource not found" } },
      },
    ]);
    const handler = listSpacesHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ parent_space_id: legalId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
    expect(result.content[0].text).toContain("doesn't exist or you don't have access");
  });
});
