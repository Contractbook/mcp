import { describe, expect, it } from "vitest";

import { deleteSpaceConfig, deleteSpaceHandler } from "../src/tools/delete-space.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";
import {
  ancestorsRoute,
  childrenRoute,
  currentUserRoute,
  otherCompanyId,
  spaceRoute,
} from "./helpers/spaces.js";

const spaceId = "0d0c9a53-3c0b-4c57-8f0a-2b8f4f1f7a22";

describe("deleteSpaceConfig", () => {
  it("rejects a space id that is not a UUID", () => {
    expect(() => deleteSpaceConfig.inputSchema.parse({ space_id: "../user" })).toThrow();
  });
});

describe("deleteSpaceHandler", () => {
  it("checks the space, then deletes it", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      { method: "DELETE", path: `/workspaces/${spaceId}`, status: 204 },
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(requests[2].headers.authorization).toBe("Bearer test-key");
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({ deleted: true, space_id: spaceId });
  });

  it("refuses a space that is being moved", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { is_being_moved: true }),
      currentUserRoute(),
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("is being moved right now");
    expect(requests.map((request) => request.method)).toEqual(["GET", "GET"]);
  });

  it("asks for approval before deleting another company's space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Partner" belongs to another company');
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests).toHaveLength(2);
  });

  it("deletes another company's space once the user approved", async () => {
    const { fetchImpl, unused } = fakeFetch([
      spaceRoute(spaceId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
      { method: "DELETE", path: `/workspaces/${spaceId}`, status: 204 },
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId, user_approved: true });

    expect(result.isError).toBeUndefined();
    expect(unused).toHaveLength(0);
  });

  it("asks for approval for a space inside another company's space", async () => {
    const rootId = "11111111-2222-4333-8444-555555555555";
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { name: "Inbox", root_id: rootId }),
      currentUserRoute(),
      ancestorsRoute(spaceId, [
        { id: rootId, name: "Deal room" },
        { id: spaceId, name: "Inbox" },
      ]),
      childrenRoute(rootId, "other"),
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Inbox" is inside "Deal room"');
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests.map((request) => request.method)).not.toContain("DELETE");
  });

  it("refuses a template space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { type: "template" }),
      currentUserRoute(),
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("space for templates");
    expect(requests.map((request) => request.method)).toEqual(["GET", "GET"]);
  });

  it("says the space may have been deleted when the request fails on the way back", async () => {
    const { fetchImpl } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      {
        method: "DELETE",
        path: `/workspaces/${spaceId}`,
        status: 504,
        body: "Gateway Timeout",
        contentType: "text/plain",
      },
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 504");
    expect(result.content[0].text).toContain("may or may not have been deleted");
  });

  it("says what to do when the space is not empty", async () => {
    const { fetchImpl } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      {
        method: "DELETE",
        path: `/workspaces/${spaceId}`,
        status: 422,
        response: { error: { type: "unprocessable_entity", message: "workspace_is_not_empty" } },
      },
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 422");
    expect(result.content[0].text).toContain("move_documents");
  });

  it("explains a space the user cannot manage", async () => {
    const { fetchImpl } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      {
        method: "DELETE",
        path: `/workspaces/${spaceId}`,
        status: 404,
        response: { error: { type: "resource not found" } },
      },
    ]);
    const handler = deleteSpaceHandler(makeClient(fetchImpl));

    const result = await handler({ space_id: spaceId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("manage permission");
  });
});
