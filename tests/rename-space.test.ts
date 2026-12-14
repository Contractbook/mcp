import { describe, expect, it } from "vitest";

import { renameSpaceConfig, renameSpaceHandler } from "../src/tools/rename-space.js";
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
const spaceId = "0d0c9a53-3c0b-4c57-8f0a-2b8f4f1f7a22";

describe("renameSpaceConfig", () => {
  it("trims the name and rejects a blank one", () => {
    expect(renameSpaceConfig.inputSchema.parse({ space_id: spaceId, name: " NDAs " }).name).toBe(
      "NDAs",
    );
    expect(() => renameSpaceConfig.inputSchema.parse({ space_id: spaceId, name: "  " })).toThrow();
  });
});

describe("renameSpaceHandler", () => {
  it("checks the space, sends the new name and returns the renamed space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      {
        method: "PATCH",
        path: `/workspaces/${spaceId}`,
        response: { id: spaceId, name: "NDAs 2026", type: "document", columns: [] },
      },
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(requests[2].headers["content-type"]).toBe("application/json");
    expect(JSON.parse(requests[2].body as string)).toEqual({ workspace: { name: "NDAs 2026" } });
    expect(JSON.parse(result.content[0].text)).toEqual({
      space: {
        id: spaceId,
        name: "NDAs 2026",
        url: `https://app.test/documents/view/workspace/${spaceId}`,
      },
    });
  });

  it("refuses a space that is being moved", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { is_being_moved: true }),
      currentUserRoute(),
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("is being moved right now");
    expect(result.content[0].text).toContain("contact Contractbook support");
    expect(requests.map((request) => request.method)).toEqual(["GET", "GET"]);
  });

  it("asks for approval before renaming another company's space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { name: "Partner", company_id: otherCompanyId }),
      currentUserRoute(),
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Partner" belongs to another company');
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests).toHaveLength(2);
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
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"Inbox" is inside "Deal room"');
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests.map((request) => request.method)).not.toContain("PATCH");
  });

  it("renames a space inside another company's space once the user approved", async () => {
    const { fetchImpl, unused } = fakeFetch([
      spaceRoute(spaceId, { name: "Inbox", root_id: "11111111-2222-4333-8444-555555555555" }),
      currentUserRoute(),
      {
        method: "PATCH",
        path: `/workspaces/${spaceId}`,
        response: { id: spaceId, name: "NDAs 2026", type: "document" },
      },
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026", user_approved: true });

    expect(result.isError).toBeUndefined();
    expect(unused).toHaveLength(0);
  });

  it("asks a user without a company for approval to rename a company's space", async () => {
    const { fetchImpl, requests } = fakeFetch([spaceRoute(spaceId), currentUserRoute(null)]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("belongs to another company");
    expect(result.content[0].text).toContain("user_approved: true");
    expect(requests).toHaveLength(2);
  });

  it("refuses a template space", async () => {
    const { fetchImpl, requests } = fakeFetch([
      spaceRoute(spaceId, { type: "template" }),
      currentUserRoute(),
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("space for templates");
    expect(requests.map((request) => request.method)).toEqual(["GET", "GET"]);
  });

  it("says the space may have been renamed when the request fails on the way back", async () => {
    const { fetchImpl } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      {
        method: "PATCH",
        path: `/workspaces/${spaceId}`,
        status: 502,
        body: "Bad Gateway",
        contentType: "text/plain",
      },
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 502");
    expect(result.content[0].text).toContain("may or may not have been renamed");
  });

  it("explains a space the user cannot manage", async () => {
    const { fetchImpl } = fakeFetch([
      spaceRoute(spaceId),
      currentUserRoute(),
      {
        method: "PATCH",
        path: `/workspaces/${spaceId}`,
        status: 404,
        response: { error: { type: "resource not found" } },
      },
    ]);
    const handler = renameSpaceHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ space_id: spaceId, name: "NDAs 2026" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 404");
    expect(result.content[0].text).toContain("manage permission");
  });
});
