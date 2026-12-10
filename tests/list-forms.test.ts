import { describe, expect, it } from "vitest";

import { listFormsHandler } from "../src/tools/list-forms.js";
import { fakeFetch } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

describe("listFormsHandler", () => {
  it("lists the forms automations can be built on", async () => {
    const { fetchImpl, requests } = fakeFetch([
      {
        method: "GET",
        path: "/drafter/automations/questionnaires",
        response: {
          questionnaires: [
            {
              id: "e5936e74-63f1-40ae-b06f-1924691e82b6",
              title: "Customer onboarding",
              slug: "customer-onboarding",
              company: { id: "0ed23356-c7e7-45d0-af0b-0765f774162e", name: "Acme" },
              categories: ["Sales"],
            },
          ],
        },
      },
    ]);
    const handler = listFormsHandler(makeClient(fetchImpl));

    const result = await handler();

    expect(requests[0].headers.authorization).toBe("Bearer test-key");
    expect(JSON.parse(result.content[0].text)).toEqual({
      forms: [
        {
          id: "e5936e74-63f1-40ae-b06f-1924691e82b6",
          title: "Customer onboarding",
          slug: "customer-onboarding",
          company: "Acme",
          categories: ["Sales"],
        },
      ],
    });
  });

  it("returns isError when the user has no access to forms", async () => {
    const { fetchImpl } = fakeFetch([
      {
        method: "GET",
        path: "/drafter/automations/questionnaires",
        status: 403,
        response: { error: { type: "forbidden" } },
      },
    ]);
    const handler = listFormsHandler(makeClient(fetchImpl));

    const result = await handler();

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("HTTP 403");
  });
});
