export const automationId = "0b9c5c0a-6b1d-4d55-9d0f-0d6a3f0f6a11";
export const triggerId = "6fac9b82-cda1-4764-ac22-948acc399d00";
export const firstActionId = "3f1e0b55-2f0b-4c59-8c9f-5a1c66b1a001";
export const newActionId = "9a4d7b1e-88c1-4f0a-a2f4-2d6f1c7e5b02";
export const resolverId = "c2b6a1f0-5d0e-4a8b-9b61-0e8f4d2a7c03";
export const templateId = "1e013958-867e-43fb-8210-c98ab139beb6";

export const documentIdPlaceholder = `{{ ${triggerId}:document:id }}`;

/** The shape `GET /automations/:id/variables/:action_id` returns for a contract_signed trigger. */
export const variablesResponse = {
  variables: [
    {
      id: triggerId,
      entity: "trigger",
      type: "contract_signed",
      name: null,
      variables: [
        {
          id: "document",
          type: "group",
          label: null,
          variables: [
            { id: "id", type: "text", label: null, placeholder: documentIdPlaceholder },
            {
              id: "title",
              type: "text",
              label: null,
              placeholder: `{{ ${triggerId}:document:title }}`,
            },
            {
              id: "party",
              type: "list_items",
              label: null,
              source: `${triggerId}:document.party`,
              as_group: true,
              variables: [
                { id: "email", type: "text", label: null },
                { id: "name", type: "text", label: null },
              ],
            },
            {
              id: "data_fields",
              type: "group",
              label: null,
              variables: [
                {
                  id: "Plan",
                  type: "select",
                  label: null,
                  placeholder: `{{ ${triggerId}:document.data_fields:Plan }}`,
                  options: [
                    { id: "o-1", value: "Basic", label: null },
                    { id: "o-2", value: "Pro", label: null },
                  ],
                },
              ],
            },
          ],
        },
        {
          id: "line_items",
          type: "list_source",
          label: "Line items",
          source: `${triggerId}:_:line_items`,
          properties: [{ id: "Name", type: "text", label: "Name" }],
        },
      ],
    },
  ],
};

export function action(id: string, order: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    automation_id: automationId,
    type: "send_for_signature",
    action_order: order,
    name: null,
    config: {},
    list_item_resolvers: {},
    ...overrides,
  };
}
