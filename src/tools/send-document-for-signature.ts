import { z } from "zod";

import type { ContractbookClient, CreatedDocument } from "../contractbook/client.js";
import { documentUrl, errorMessage, formatParties } from "./shared.js";

export const sendDocumentForSignatureConfig = {
  title: "Send Document for Signature",
  description:
    "Sends a draft document for signature: the draft becomes a contract pending signatures. " +
    "Call this only when the user explicitly asks to send a specific document — never as an automatic " +
    "follow-up to creating a draft, which stays a draft until the user says otherwise. " +
    "Sending cannot be undone from here and can email people right away, so make sure the user has " +
    "named the document and knows who its signees are; list_documents shows them. " +
    "Only drafts can be sent. The document is never signed on the user's behalf. " +
    "The response lists next_to_sign, the signees whose turn it is to sign. Contractbook emails each " +
    "of them a signing request, except the user who sent the document, who signs in Contractbook at " +
    "the returned url instead. With a strict or grouped signing order the later signees are emailed " +
    "only when their turn comes, so if the user is the only one in next_to_sign nobody has been " +
    "emailed yet and they have to sign first. " +
    "Always tell the user who is next to sign. You may not know which signee the user is, so do not " +
    "claim that someone was emailed unless you know they are not the user: name the next signees " +
    "and add that if one of them is the user, they sign at the url. " +
    "If the API rejects the send, relay its reason. data_field_value_required means a required data " +
    "field is empty; get_document_content with include_data_fields shows which. " +
    "Always share the contract's url with the user.",
  inputSchema: z.object({
    document_id: z.uuid().describe("ID of the draft to send for signature"),
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
};

export type SendDocumentForSignatureArgs = z.infer<
  typeof sendDocumentForSignatureConfig.inputSchema
>;

export function sendDocumentForSignatureHandler(client: ContractbookClient, appUrl: string) {
  return async (args: SendDocumentForSignatureArgs) => {
    try {
      const response = await client.sendDocument(args.document_id, { autosign: false });
      if (!response.document) {
        throw new Error("The API answered without a document");
      }
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(formatSentDocument(response.document, appUrl)),
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: errorMessage(error) }],
      };
    }
  };
}

function formatSentDocument(document: CreatedDocument, appUrl: string) {
  return {
    document: {
      id: document.id,
      url: documentUrl(appUrl, document),
      title: document.title,
      state: document.state,
      type: document.type,
      signing_order_mode: document.signing_order_mode,
      to_be_signed_by: document.to_be_signed_by,
      next_to_sign: nextToSign(document),
      parties: formatParties(document.parties),
    },
  };
}

function nextToSign(document: CreatedDocument) {
  const signees = (document.parties ?? []).flatMap((party) => party.signees ?? []);
  const firstOrder = Math.min(...signees.map((signee) => signee.order ?? 0));
  return signees
    .filter(
      (signee) => document.signing_order_mode === "random" || (signee.order ?? 0) === firstOrder,
    )
    .map((signee) => ({ full_name: signee.full_name, email: signee.email }));
}
