import { describe, expect, it } from "vitest";

import {
  sendDocumentForSignatureConfig,
  sendDocumentForSignatureHandler,
} from "../src/tools/send-document-for-signature.js";
import { fakeFetch, type Route } from "./helpers/fake-fetch.js";
import { makeClient } from "./helpers/make-client.js";

const documentId = "1e013958-867e-43fb-8210-c98ab139beb6";
const appUrl = "https://app.test";
const sendPath = `/v3/documents/${documentId}/send`;

const jane = { full_name: "Jane Doe", email: "jane@acme.com" };
const joe = { full_name: "Joe Bloggs", email: "joe@acme.com" };
const john = { full_name: "John Roe", email: "john@sender.com" };

function sentDocument(signingOrderMode: string) {
  return {
    id: documentId,
    title: "NDA with ACME",
    state: "pending",
    type: "contract",
    signing_order_mode: signingOrderMode,
    to_be_signed_by: "owner_and_others",
    parties: [
      {
        type: "company",
        name: "ACME Inc",
        signees: [
          { ...jane, order: 1 },
          { ...joe, order: 2 },
        ],
      },
      { type: "company", name: "Sender Inc", signees: [{ ...john, order: 0 }] },
    ],
  };
}

async function send(route: Omit<Route, "method" | "path">) {
  const { fetchImpl, requests } = fakeFetch([{ method: "POST", path: sendPath, ...route }]);
  const handler = sendDocumentForSignatureHandler(makeClient(fetchImpl), appUrl);
  const result = await handler({ document_id: documentId });
  return { result, requests };
}

describe("sendDocumentForSignatureConfig", () => {
  it("accepts a document_id", () => {
    const args = { document_id: documentId };
    expect(sendDocumentForSignatureConfig.inputSchema.parse(args)).toEqual(args);
  });

  it("requires a document_id", () => {
    expect(() => sendDocumentForSignatureConfig.inputSchema.parse({})).toThrow();
  });

  it("rejects a non-UUID document_id", () => {
    expect(() =>
      sendDocumentForSignatureConfig.inputSchema.parse({ document_id: "nope" }),
    ).toThrow();
  });

  it("is marked as a destructive, non-idempotent write", () => {
    expect(sendDocumentForSignatureConfig.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });
});

describe("sendDocumentForSignatureHandler", () => {
  it("POSTs to /v3/documents/{id}/send without autosigning", async () => {
    const { result, requests } = await send({ response: { document: { id: documentId } } });

    expect(result.isError).toBeUndefined();
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request.method).toBe("POST");
    expect(request.url.pathname).toBe(sendPath);
    expect(request.url.search).toBe("");
    expect(request.headers.authorization).toBe("Bearer test-key");
    expect(request.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(request.body as string)).toEqual({ autosign: false });
  });

  it("formats the sent contract and strips non-whitelisted fields", async () => {
    const { result } = await send({
      response: {
        document: {
          id: documentId,
          title: "NDA with ACME",
          state: "pending",
          type: "contract",
          version: "v-2",
          signing_order_mode: "strict",
          to_be_signed_by: "owner_and_others",
          events: [],
          comments: [],
          parties: [
            {
              id: "p-1",
              type: "company",
              name: "ACME Inc",
              reference: "Recipient",
              signees: [{ id: "s-1", ...jane, order: 1, auth_token: "secret", signed_at: null }],
            },
          ],
        },
      },
    });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({
      document: {
        id: documentId,
        url: `https://app.test/contract/NDA%20with%20ACME/${documentId}`,
        title: "NDA with ACME",
        state: "pending",
        type: "contract",
        signing_order_mode: "strict",
        to_be_signed_by: "owner_and_others",
        next_to_sign: [jane],
        parties: [
          {
            type: "company",
            name: "ACME Inc",
            reference: "Recipient",
            signees: [{ ...jane, order: 1 }],
          },
        ],
      },
    });
  });

  it.each(["strict", "grouped"])(
    "lists only the first signees as next to sign in %s order",
    async (signingOrderMode) => {
      const { result } = await send({ response: { document: sentDocument(signingOrderMode) } });

      expect(JSON.parse(result.content[0].text).document.next_to_sign).toEqual([john]);
    },
  );

  it("lists every signee of the first group as next to sign", async () => {
    const document = sentDocument("grouped");
    document.parties[0].signees[0].order = 0;
    const { result } = await send({ response: { document } });

    expect(JSON.parse(result.content[0].text).document.next_to_sign).toEqual([jane, john]);
  });

  it("lists every signee as next to sign in random order", async () => {
    const { result } = await send({ response: { document: sentDocument("random") } });

    expect(JSON.parse(result.content[0].text).document.next_to_sign).toEqual([jane, joe, john]);
  });

  it("lists nobody as next to sign when the document has no signees", async () => {
    const { result } = await send({ response: { document: { id: documentId } } });

    expect(JSON.parse(result.content[0].text).document.next_to_sign).toEqual([]);
  });

  it.each([
    [400, { error: { type: "bad_request", message: "data_field_value_required" } }],
    [422, { error: { type: "unprocessable_entity", message: "incorrect_document_state: signed" } }],
  ])("returns the API reason alone when the send is rejected with %i", async (status, body) => {
    const { result } = await send({ status, response: body });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe(`HTTP ${status}: ${JSON.stringify(body)}`);
  });

  it.each([500, 502])("says the outcome is unknown on a %i", async (status) => {
    const { result } = await send({ status, contentType: "text/html", response: "Server Error" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(`HTTP ${status}: Server Error`);
    expect(result.content[0].text).toContain("may or may not have been sent");
  });

  it("says the outcome is unknown when the request does not complete", async () => {
    const fetchImpl = (async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    const handler = sendDocumentForSignatureHandler(makeClient(fetchImpl), appUrl);

    const result = await handler({ document_id: documentId });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("socket hang up");
    expect(result.content[0].text).toContain("may or may not have been sent");
  });

  it("says the outcome is unknown when a successful answer has no document", async () => {
    const { result } = await send({ response: {} });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("The API answered without a document");
    expect(result.content[0].text).toContain("may or may not have been sent");
  });
});
