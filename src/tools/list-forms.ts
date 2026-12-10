import { z } from "zod";

import type { ContractbookClient } from "../contractbook/client.js";
import { errorResult, jsonResult } from "./automation-shared.js";

export const listFormsConfig = {
  title: "List Forms",
  description:
    "Lists the forms (questionnaires) the user can build automations on. " +
    "Use a form's id as questionnaire_id in the drafter_questionnaire_completed trigger, which fires when the form is submitted, " +
    "or in the prefill_drafter_questionnaire action.",
  inputSchema: z.object({}),
  annotations: {
    readOnlyHint: true,
    openWorldHint: true,
  },
};

export function listFormsHandler(client: ContractbookClient) {
  return async () => {
    try {
      const response = await client.listForms();
      return jsonResult({
        forms: (response.questionnaires ?? []).map((form) => ({
          id: form.id,
          title: form.title,
          slug: form.slug,
          company: form.company?.name,
          categories: form.categories,
        })),
      });
    } catch (error) {
      return errorResult(error);
    }
  };
}
