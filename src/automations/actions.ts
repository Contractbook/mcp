import { randomUUID } from "node:crypto";

import { z } from "zod";

import { dataFieldTypes, signatureVerificationMethods } from "../tools/shared.js";
import {
  documentId,
  documentVariables,
  emailOrPlaceholder,
  placeholder,
  selectedRelationships,
  type StepConfig,
  type StepDefinition,
  template,
  variableLabel,
  withPlaceholder,
} from "./common.js";
import { comparisonShape, conditionGroup } from "./conditions.js";

const timeScales = ["hours", "days", "weeks", "months", "years"] as const;

// Task actions

const offset = z.strictObject({
  num_units: z.number().int().min(1),
  time_scale: z.enum(timeScales),
  backwards: z.boolean().describe("true counts back from the reference date, false forward"),
});

const today = () => new Date().toISOString().slice(0, 10);

const dateInput = z
  .union(
    [placeholder, z.iso.date().refine((date) => date > today(), "must be a date in the future")],
    { error: "must be a single variable placeholder or a YYYY-MM-DD date in the future" },
  )
  .describe("A date placeholder, or a fixed YYYY-MM-DD date that is still in the future");

const dueDate = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("manual_or_variable"),
      input: dateInput,
      offset: offset.optional().describe("Shifts the input date"),
    }),
    z.strictObject({
      type: z.literal("relative_to_execution_date"),
      offset: offset.describe("Distance from the day the automation runs"),
    }),
  ])
  .describe("When the task is due");

const alert = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("manual_or_variable"),
    input: dateInput,
    offset: offset.optional().describe("Shifts the input date"),
  }),
  z.strictObject({
    type: z.literal("relative_to_due_date"),
    offset: offset
      .extend({
        backwards: z
          .literal(true)
          .describe("Always true: an alert after the due date fails the run"),
      })
      .describe("How long before the due date the alert is sent"),
  }),
]);

const participant = z.strictObject({
  email: emailOrPlaceholder.describe("One email address, or a placeholder that resolves to one"),
});

const taskShape = {
  document_id: documentId,
  title: template.min(1).describe("Task title; may contain placeholders"),
  description: template.describe("Task description; may contain placeholders or be empty"),
  assignees: z.array(participant).min(1).describe("People who must complete the task"),
  followers: z.array(participant).describe("People kept informed; may be empty"),
  due_date: dueDate,
  alerts: z.array(alert).describe("Reminders sent before the due date; may be empty"),
};

const taskExample = {
  document_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}",
  title: "Review {{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:title }}",
  description: "",
  assignees: [{ email: "legal@example.com" }],
  followers: [],
  due_date: {
    type: "relative_to_execution_date",
    offset: { num_units: 3, time_scale: "days", backwards: false },
  },
  alerts: [
    {
      type: "relative_to_due_date",
      offset: { num_units: 1, time_scale: "days", backwards: true },
    },
  ],
};

function taskVariables(group: string): string {
  return (
    `\`${group}\` (id, title, description, type, due_date) and the \`${group}.assignee\` and ` +
    `\`${group}.follower\` lists (full_name, email)`
  );
}

const taskNotes = [
  "People who are not yet on the document get it shared with them as reviewers.",
  "List one assignee or follower per entry; an entry must resolve to a single email address.",
];

// Data transformations

const label = variableLabel.describe(
  "Name of the resulting variable, unique within the action; it becomes `{{ <action_id>:<transform_type>:<label> }}`",
);

const input = placeholder.describe("The variable to transform");

const outputDateFormats = [
  "YYYY-MM-DD",
  "YYYY/MM/DD",
  "DD-MM-YYYY",
  "DD.MM.YYYY",
  "DD/MM/YYYY",
  "MM.DD.YYYY",
  "MM/DD/YYYY",
  "D MMM YYYY",
  "D MMMM YYYY",
  "D. MMMM YYYY",
  "DD MMMM YYYY",
  "DD MMMM, YYYY",
  "MMM DD YYYY",
  "MMM Do, YYYY",
  "MMMM DD YYYY",
  "MMMM DD, YYYY",
  "YYYY",
] as const;

const inputDateFormats = [...outputDateFormats, "{ISO:Extended}", "unix_timestamp_ms"] as const;

function transform<Type extends string, Definition extends z.ZodType>(
  type: Type,
  definition: Definition,
) {
  return z.strictObject({
    transform_type: z.literal(type),
    definitions: z
      .array(definition)
      .min(1)
      .refine(
        (definitions) =>
          new Set(definitions.map((item) => (item as { label: string }).label)).size ===
          definitions.length,
        "labels must be unique",
      ),
  });
}

const transformData = z.discriminatedUnion("transform_type", [
  transform(
    "lookup_table",
    z.strictObject({
      variable: input,
      label,
      lookup_method: z
        .enum(["exact", "contains"])
        .optional()
        .describe("How the input is matched against original_value (default exact)"),
      lookup_table: z.array(
        z.strictObject({
          original_value: z.string(),
          transformed_value: template.describe("Result for this row; may contain placeholders"),
        }),
      ),
      fallback: template
        .optional()
        .describe("Result when no row matches; the input is kept when this is empty or absent"),
    }),
  ),
  transform(
    "date_formatting",
    z.strictObject({
      variable: input,
      label,
      from_format: z.enum(inputDateFormats).describe("Format of the input"),
      to_format: z.enum(outputDateFormats).describe("Format to produce; month names are English"),
    }),
  ),
  transform(
    "date_calculation",
    z.discriminatedUnion("operator", [
      z.strictObject({
        variable: input,
        label,
        operator: z.enum(["add", "subtract"]),
        time_scale: z.enum(timeScales),
        num_units: z
          .union([z.number().int().min(1), z.string().regex(/^0*[1-9]\d*$/), placeholder], {
            error: "must be a whole number of at least 1 or a single variable placeholder",
          })
          .describe("A whole number above 0, or a placeholder that resolves to one"),
      }),
      z.strictObject({
        variable: input,
        label,
        operator: z.enum(["last_day_of_month", "first_day_of_next_month"]),
      }),
    ]),
  ),
  transform(
    "math_formula",
    z.strictObject({
      label,
      formula: template
        .min(1)
        .describe("Arithmetic over numbers and placeholders, e.g. `{{ ... }} * 12`"),
    }),
  ),
  transform(
    "find_and_replace",
    z.strictObject({
      variable: input,
      label,
      find: z.string().min(1).describe("Text to find, or a regular expression when regex is true"),
      replace_with: template.describe("Replacement; may be empty"),
      regex: z.boolean().optional().describe("Treat find as a regular expression (default false)"),
    }),
  ),
  transform("extract_email", z.strictObject({ variable: input, label })),
  transform("extract_number", z.strictObject({ variable: input, label })),
  transform(
    "split_by",
    z.strictObject({
      variable: input,
      label,
      split_by: z.string().min(1).describe("Separator to split the input on"),
    }),
  ),
]);

// Document actions

// The API's own check on publish, which the builder's looser one also lets through.
const fileUrl =
  /^https?:\/\/.(www\.)?[-a-zA-Z0-9@:%._+~#=]{2,256}\.[a-z]{2,6}\b[-a-zA-Z0-9@:%_+.~#?&/\\=()]*$/i;

const urlOrPlaceholder = z.union([z.string().regex(fileUrl), placeholder], {
  error: "must be a full http or https URL with a domain name, or a single variable placeholder",
});

const normalized = (email: string) => email.trim().toLowerCase();

const assignedDataFields = z
  .array(
    z.strictObject({
      name: z.string().min(1).describe("Data field name"),
      type: z.enum(dataFieldTypes),
    }),
  )
  .describe("Data fields this person is asked to fill in");

const signee = z.strictObject({
  email: z
    .union([z.email(), withPlaceholder], {
      error: "must be an email address, or text with a variable placeholder in it",
    })
    .describe("Signee's email address, or text with a placeholder that resolves to one"),
  full_name: template.optional(),
  title: template.optional(),
  order: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      "Position in the signing order, counted across all parties: lower signs first (default: where the signee is listed). " +
        "Used when signing_order_mode is strict or grouped, and strict is saved when a position is given without a mode; " +
        "in grouped mode signees given the same position sign in parallel",
    ),
  signature_verification_methods: z
    .array(z.enum(signatureVerificationMethods))
    .min(1)
    .optional()
    .describe("Allowed signature types (default sms); the document owner can have only one"),
  assigned_data_fields: assignedDataFields.optional(),
});

const party = z.strictObject({
  type: z.enum(["personal", "company"]),
  name: template.optional().describe("Party name; may contain placeholders"),
  reference: template.optional().describe("How the party is referred to, e.g. Recipient"),
  address: template.optional(),
  number: template.optional().describe("Company VAT number or CVR"),
  signees: z.array(signee).describe("People who sign for this party"),
});

type Party = z.infer<typeof party>;

const dynamicTable = z.strictObject({
  id: z.string().min(1).describe("ID of the dynamic table placeholder in the template"),
  source: z
    .string()
    .min(1)
    .describe(
      "`source` of a table listed under `tables` in add_automation_action's available_variables",
    ),
  columns: z
    .array(
      z.strictObject({
        label: template.describe("Column heading"),
        formatting: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .describe("Columns, in order"),
  fields: z
    .array(z.string())
    .describe("Property of the source shown in each column, in the same order as columns"),
  filter_config: z
    .strictObject({
      filter_by: z.string().describe("Property of the source to filter rows on"),
      property_type: comparisonShape.variable_type,
      operator: comparisonShape.operator,
      arguments: comparisonShape.arguments.describe(
        "One literal value to compare with; placeholders are not resolved here. " +
          "Empty for is_true, is_false, is_empty and is_not_empty",
      ),
    })
    .optional()
    .describe("Only include the rows that match"),
});

const draft = z.strictObject({
  title: template
    .regex(/\S/, "must not be blank")
    .describe("Draft title, e.g. the template's title plus a placeholder"),
  message: z
    .strictObject({ content: template })
    .optional()
    .describe(
      "Message shown to recipients (default: none; pass the template's default_message to keep it)",
    ),
  signing_order_mode: z
    .enum(["strict", "grouped", "random"])
    .optional()
    .describe(
      "strict: one signee after another; grouped: by position, same position in parallel; random: any order",
    ),
  parties: z
    .array(party)
    .refine((parties) => {
      const emails = parties.flatMap((item) => item.signees.map(({ email }) => normalized(email)));
      return new Set(emails).size === emails.length;
    }, "a signee email must not be used twice, also not in another party")
    .optional()
    .describe("Parties and their signees; the template's own parties are not carried over"),
  data_fields: z
    .array(
      z.strictObject({
        id: z.uuid().describe("ID of the template data field, from get_template"),
        name: z.string().optional().describe("Name of the data field, from get_template"),
        value: template.describe(
          "Value as a string, may contain placeholders: dates as YYYY-MM-DD, plain numbers, true/false for checkboxes",
        ),
      }),
    )
    .optional()
    .describe(
      "Values for the template's data fields. A field not listed here is empty on the draft, even when the template gives it a value, " +
        "so also list the template values to keep (get_template shows them)",
    ),
  attachments: z
    .array(z.strictObject({ source: urlOrPlaceholder.describe("File URL, or a placeholder") }))
    .refine(
      (files) => new Set(files.map((file) => file.source)).size === files.length,
      "a file must not be attached twice",
    )
    .optional()
    .describe("Files attached in addition to the template's attachments"),
  dynamic_tables: z
    .array(dynamicTable)
    .optional()
    .describe("Rows for the template's dynamic tables, taken from table variables"),
});

/**
 * The API lets the signee at position 0 sign first and then the ones at the next position, so a
 * sequence that starts later or has a gap leaves signees without access. The positions given are
 * therefore turned into ranks; a signee without one takes the place it is listed at.
 */
function signingRanks(orders: (number | undefined)[], grouped: boolean): number[] {
  const sorted = orders
    .map((order, listed) => ({ order, listed, position: order ?? listed }))
    .sort(
      (a, b) =>
        a.position - b.position ||
        Number(a.order === undefined) - Number(b.order === undefined) ||
        a.listed - b.listed,
    );
  const ranks: number[] = [];
  let rank = -1;
  let previous: number | undefined;
  for (const { order, listed } of sorted) {
    const sameGroup = grouped && order !== undefined && order === previous;
    rank += sameGroup ? 0 : 1;
    previous = order;
    ranks[listed] = rank;
  }
  return ranks;
}

/** Splits parties with nested signees into the party and signee lists the API stores. */
function prepareDraft(config: StepConfig): StepConfig {
  const { parties = [], ...rest } = (config.draft ?? {}) as z.infer<typeof draft>;
  const identified = parties.map((item: Party) => ({ id: randomUUID(), ...item }));
  const signees = identified.flatMap(({ id, type, signees }) =>
    signees.map((item) => ({ ...item, visible_party_id: id, type })),
  );
  // Without a mode the API signs in the order listed, which would drop a position asked for.
  const mode =
    rest.signing_order_mode ??
    (signees.some((item) => item.order !== undefined) ? "strict" : undefined);
  const ranks =
    mode === "strict" || mode === "grouped"
      ? signingRanks(
          signees.map((item) => item.order),
          mode === "grouped",
        )
      : [];

  return {
    ...config,
    draft: {
      ...rest,
      ...(mode && { signing_order_mode: mode }),
      // The builder's validation needs these to be present. An empty data_fields list also means
      // "no data field has a value" to the API, where an absent one keeps the template's values.
      message: rest.message ?? { content: "" },
      data_fields: rest.data_fields ?? [],
      attachments: rest.attachments ?? [],
      dynamic_tables: rest.dynamic_tables ?? [],
      visible_parties: identified.map(({ id, type, name, address, number, reference }) => ({
        id,
        type,
        name: name ?? "",
        address: address ?? "",
        number: number ?? "",
        reference: reference ?? "",
      })),
      parties: signees.map((item, index) => ({
        visible_party_id: item.visible_party_id,
        type: item.type,
        email: item.email,
        full_name: item.full_name ?? "",
        title: item.title ?? "",
        order: ranks[index],
        signature_verification_methods: item.signature_verification_methods ?? ["sms"],
        assigned_data_fields: item.assigned_data_fields ?? [],
      })),
    },
  };
}

const dataFieldDateFormats = [...outputDateFormats, "medium", "long"] as const;

const literalValueChecks: Record<string, { fits: (value: string) => boolean; expected: string }> = {
  date: { fits: (value) => z.iso.date().safeParse(value).success, expected: "a YYYY-MM-DD date" },
  number: {
    fits: (value) => /^[+-]?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(value),
    expected: "a plain number such as 1200 or 1200.5",
  },
  checkbox: { fits: (value) => value === "true" || value === "false", expected: "true or false" },
};

const dataFieldValue = z
  .strictObject({
    name: template
      .min(1)
      .describe(
        "Data field name, unique within the action; a field with this name and type is updated or created",
      ),
    type: z.enum(dataFieldTypes),
    value: template
      .min(1)
      .describe(
        "Value as a string, may contain placeholders: YYYY-MM-DD for date, a plain number for number, true or false for checkbox",
      ),
    formatting: z
      .union([
        z
          .strictObject({ date: z.enum(dataFieldDateFormats).nullable() })
          .describe("Display format of a date field"),
        z
          .strictObject({
            grouping: z.enum(["none", "dot", "comma", "space"]).nullable(),
            fractional: z.boolean(),
          })
          .describe("Display format of a number field"),
      ])
      .optional(),
  })
  .superRefine((field, context) => {
    const check = literalValueChecks[field.type];
    if (check && !field.value.includes("{{") && !check.fits(field.value)) {
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: `must be ${check.expected} or contain a placeholder`,
      });
    }
    const formats = field.formatting && ("date" in field.formatting ? "date" : "number");
    if (formats && formats !== field.type) {
      context.addIssue({
        code: "custom",
        path: ["formatting"],
        message: `${formats} formatting cannot be used on a ${field.type} field`,
      });
    }
  });

const collaborator = z.strictObject({
  email: emailOrPlaceholder.describe("One email address, or a placeholder that resolves to one"),
  role: z
    .enum(["reviewer", "filler", "editor", "manager"])
    .describe("filler and editor apply to drafts only; on a contract they become reviewer"),
  can_send_for_signature: z.boolean().optional(),
  can_access_private_comments: z.boolean().optional(),
  can_access_private_history: z.boolean().optional(),
  assign_all_data_fields: z
    .boolean()
    .optional()
    .describe("For a filler: assign every data field (default true)"),
  assigned_data_fields: assignedDataFields
    .optional()
    .describe("For a filler with assign_all_data_fields false: the data fields to assign"),
});

const nameValue = (name: z.ZodString, value: string) =>
  z
    .array(
      z.strictObject({
        name,
        value: z.union([template.trim().min(1), z.number(), z.boolean()]).describe(value),
      }),
    )
    .refine(
      (items) => new Set(items.map((item) => item.name)).size === items.length,
      "names must be unique",
    );

const webhookUrl =
  /^https?:\/\/(www\.)?[-a-zA-Z0-9@:%._~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b[-a-zA-Z0-9()@:%_.~#?&/=]*$/;

// CRM actions

const property = z.strictObject({
  name: z.string().min(1).describe("API name of the property in the CRM, not its label"),
  value: z
    .union([template, z.array(z.string()), z.number(), z.null()])
    .describe("New value; strings may contain placeholders"),
});

const properties = z.array(property).min(1).describe("Properties to set");

const crmVariables =
  "the updated record's fields and related records, loaded from the CRM; read them from add_automation_action";

export const actions: StepDefinition[] = [
  {
    type: "only_continue_if",
    summary: "Stop the automation here unless a set of conditions holds",
    config: z.strictObject({ condition_group: conditionGroup }),
    example: {
      condition_group: {
        operator: "and",
        conditions: [
          {
            variable_placeholder:
              "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Contract value }}",
            variable_type: "number",
            operator: "is_greater_than",
            arguments: ["10000"],
          },
        ],
        child_groups: [],
      },
    },
    variables: "none",
    notes: [
      "When the conditions are not met the later actions are skipped; the run is not marked as failed.",
      "Comparing an empty value as a number, date or time fails the run; add an is_not_empty condition first when the value may be missing.",
    ],
  },
  {
    type: "move_to_space",
    summary: "Move a document into a space, creating the space if needed",
    config: z.strictObject({
      document_id: documentId,
      workspace_reference: z
        .string()
        .min(1)
        .describe(
          "Space to move the document to: a space ID (only with a null target_workspace_reference), or a name (may contain placeholders) that is created when no such space exists",
        ),
      target_workspace_reference: z
        .string()
        .min(1)
        .nullable()
        .describe(
          "Parent space, by ID or name, in which a space given by name is looked up or created; null for the top level",
        ),
    }),
    example: {
      document_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}",
      workspace_reference: "Signed contracts",
      target_workspace_reference: null,
    },
    variables: "`workspace` (id) and " + documentVariables,
  },
  {
    type: "create_draft",
    summary: "Create a draft from a template, filling in its title, parties and data fields",
    config: z.strictObject({
      template_id: z.uuid().describe("Template to create the draft from, from list_templates"),
      draft: draft.describe(
        "What the draft gets. Only the title is required, but the template's parties, message and data field values are not carried over: " +
          "what is not given here is empty on the draft",
      ),
    }),
    example: {
      template_id: "1e013958-867e-43fb-8210-c98ab139beb6",
      draft: {
        title: "NDA for {{ 6fac9b82-cda1-4764-ac22-948acc399d00:webhook:company }}",
        parties: [
          {
            type: "company",
            name: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:webhook:company }}",
            reference: "Recipient",
            signees: [{ email: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:webhook:email }}" }],
          },
        ],
        data_fields: [
          {
            id: "0d2c5d5e-33a4-4c0e-8a8f-7f1f3c1f2b10",
            name: "Effective date",
            value: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:webhook:start_date }}",
          },
        ],
      },
    },
    variables: "the new draft, as " + documentVariables,
    notes: [
      "Call get_template first to learn the template's data field IDs and names.",
      "The saved config is laid out differently from this one (signees under `parties`, parties under `visible_parties`). Always send the layout described here, also when changing a saved action.",
    ],
    prepare: prepareDraft,
  },
  {
    type: "create_or_update_data_fields",
    summary: "Set data field values on a document, creating the fields that do not exist",
    config: z.strictObject({
      document_id: documentId,
      data_fields: z
        .array(dataFieldValue)
        .min(1)
        .refine(
          (fields) => new Set(fields.map((field) => field.name)).size === fields.length,
          "data field names must be unique",
        ),
    }),
    example: {
      document_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}",
      data_fields: [
        {
          name: "Signed on",
          type: "date",
          value: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:signed_at }}",
        },
        { name: "Status", type: "text", value: "Active" },
      ],
    },
    variables: "`data_field`, one variable per configured field, by name",
    notes: ["Data fields used in the body of a signed contract cannot be changed."],
  },
  {
    type: "share_document",
    summary: "Share a document with collaborators",
    config: z.strictObject({
      document_id: documentId,
      collaborators: z.array(collaborator).min(1),
      message: template.describe("Message sent with the invitation; may be empty"),
    }),
    example: {
      document_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}",
      collaborators: [{ email: "legal@example.com", role: "reviewer" }],
      message: "Please take a look.",
    },
    variables: documentVariables,
  },
  {
    type: "send_for_signature",
    summary: "Send a draft for signature",
    config: z.strictObject({
      document_id: documentId,
      autosign: z
        .boolean()
        .optional()
        .describe("Also sign on behalf of the automation's owner (default false)"),
      send_as_company_name: z
        .boolean()
        .optional()
        .describe(
          "Show the company name as the sender instead of the owner's name (default false)",
        ),
    }),
    example: { document_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}" },
    variables: documentVariables,
    notes: [
      "The draft needs at least one signee with an email, and every required data field filled in.",
      "Once published this sends real documents without anyone reviewing them; confirm with the user that this is intended.",
    ],
  },
  {
    type: "upload_document",
    summary: "Store a file from a URL as an uploaded contract",
    config: z.strictObject({
      title: template.min(1).describe("Title of the stored contract; may contain placeholders"),
      url: urlOrPlaceholder.describe("URL of the file, or a placeholder that resolves to one"),
      date: z
        .union([z.iso.date(), placeholder], {
          error: "must be a YYYY-MM-DD date or a single variable placeholder",
        })
        .describe("Contract date as YYYY-MM-DD, or a placeholder"),
      parties: z.array(emailOrPlaceholder).optional().describe("Emails of the contract's parties"),
      state: z
        .union([z.enum(["signed", "irrelevant"]), placeholder], {
          error: "must be signed, irrelevant or a single variable placeholder",
        })
        .optional()
        .describe("signed marks the contract as signed"),
    }),
    example: {
      title: "Agreement with {{ 6fac9b82-cda1-4764-ac22-948acc399d00:webhook:company }}",
      url: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:webhook:file_url }}",
      date: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:meta:triggered_at }}",
      state: "signed",
    },
    variables:
      "`document` (id, title, state, document_url, date, sc_parties) and `document_owner` (id, full_name, email)",
    notes: ["Files up to 48 MB are accepted."],
  },
  {
    type: "webhook_action",
    summary: "Send an HTTP POST or PATCH request with a JSON or form body to a URL",
    config: z.strictObject({
      url: z
        .union([z.string().regex(webhookUrl), withPlaceholder], {
          error:
            "must be a full http or https URL with a domain name or IP address (not localhost), or text with a variable placeholder in it",
        })
        .describe("Full URL with scheme and a public host name; may contain placeholders"),
      method: z.enum(["post", "patch"]).optional().describe("Default post"),
      fields: nameValue(
        z
          .string()
          .regex(/^\w+(?:\.\w+)*$/, "must be words joined by dots")
          .describe("Key in the request body; dots nest objects, e.g. customer.email"),
        "Value; strings may contain placeholders",
      ).describe("Body of the request; may be empty"),
      headers: nameValue(
        z.string().trim().min(1).describe("Header name"),
        "Header value; may contain placeholders",
      ).describe(
        "Extra request headers; may be empty. Content-Type may be application/json (default) or application/x-www-form-urlencoded",
      ),
    }),
    example: {
      url: "https://example.com/hooks/contract-signed",
      method: "post",
      fields: [
        { name: "document.id", value: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:id }}" },
        {
          name: "document.title",
          value: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:title }}",
        },
      ],
      headers: [],
    },
    variables: "none; the response is not available to later steps",
    notes: [
      "Headers are stored with the automation, so anyone who can open it can read a token placed there.",
    ],
  },
  {
    type: "prefill_drafter_questionnaire",
    summary: "Send someone a form (questionnaire) with some answers already filled in",
    config: z.strictObject({
      questionnaire_id: z.uuid().describe("ID of the form, from list_forms"),
      email: emailOrPlaceholder.describe("Recipient's email address, or a placeholder"),
      message: template.optional().describe("Message sent to the recipient"),
      answers: z
        .record(z.string(), z.record(z.string(), z.unknown()))
        .optional()
        .describe("Prefilled answers, as { <form step id>: { <question name>: value } }"),
    }),
    example: {
      questionnaire_id: "7b0b8a52-8c26-4f0e-9d5c-2f3f8f1f8c11",
      email: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document_owner:email }}",
      answers: {
        step1: { companyName: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:title }}" },
      },
    },
    variables:
      "`questionnaire` (questionnaire_title, questionnaire_recipient_email, answers_id, questionnaire_url) and one group per form step",
  },
  {
    type: "create_custom_task",
    summary: "Create a task on a document",
    config: z.strictObject(taskShape),
    example: taskExample,
    variables: taskVariables("task"),
    notes: taskNotes,
  },
  {
    type: "create_reminder",
    summary: "Create a renewal, obligation, expiration or milestone reminder on a document",
    config: z.strictObject({
      ...taskShape,
      type: z.enum(["renewal", "obligation", "expiration", "milestone"]).describe("Reminder kind"),
    }),
    example: { ...taskExample, type: "renewal" },
    variables: taskVariables("reminder"),
    notes: taskNotes,
  },
  {
    type: "request_approval",
    summary: "Ask people to approve a document, optionally blocking signature until they do",
    config: z.strictObject({
      ...taskShape,
      prevent_signature_until_completed: z
        .boolean()
        .describe(
          "Block sending for signature until approved; only takes effect when the document owner is among the assignees or followers",
        ),
      reopen_on_withdrawal: z
        .boolean()
        .optional()
        .describe("Ask for approval again if the document is withdrawn from signature"),
    }),
    example: { ...taskExample, prevent_signature_until_completed: true },
    variables: taskVariables("approval"),
    notes: taskNotes,
  },
  {
    type: "request_review",
    summary: "Ask people to review a document",
    config: z.strictObject(taskShape),
    example: taskExample,
    variables: taskVariables("review"),
    notes: taskNotes,
  },
  {
    type: "transform_data",
    summary:
      "Derive new variables from existing ones: lookup table, date formatting or calculation, math, find and replace, split, extract email or number",
    config: transformData,
    example: {
      transform_type: "date_calculation",
      definitions: [
        {
          variable: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Start date }}",
          label: "Renewal date",
          operator: "add",
          time_scale: "years",
          num_units: 1,
        },
      ],
    },
    variables:
      "one variable per definition, `{{ <action_id>:<transform_type>:<label> }}`; split_by produces a list instead",
    notes: [
      "One action runs one transform_type over all its definitions; add another action for a different type.",
      "date_calculation needs an ISO date or datetime as input and returns YYYY-MM-DD.",
      "extract_email and extract_number fail the run when the input has no match.",
    ],
  },
  {
    type: "slack_send_message",
    summary: "Send a message to a Slack channel or user",
    integration: "slack",
    config: z.strictObject({
      channel_or_user_id: z
        .string()
        .min(1)
        .describe(
          "Slack ID of a public channel (C…) or a user (U…), not its name; ask the user for it",
        ),
      message: template.min(1).describe("Message text; may contain placeholders and @mentions"),
    }),
    example: {
      channel_or_user_id: "C024BE91L",
      message: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document:title }} was signed",
    },
    variables: "none",
  },
  {
    type: "hubspot_update_deal",
    summary: "Update properties of a HubSpot deal",
    integration: "hubspot",
    config: z.strictObject({
      deal_id: template.min(1).describe("HubSpot deal ID, usually a placeholder"),
      properties,
    }),
    example: {
      deal_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:deal:hs_object_id }}",
      properties: [{ name: "dealstage", value: "closedwon" }],
    },
    variables: "`deal`, `deal_owner`, `deal_company`: " + crmVariables,
  },
  {
    type: "pipedrive_update_deal",
    summary: "Update fields of a Pipedrive deal",
    integration: "pipedrive",
    config: z.strictObject({
      deal_id: template.min(1).describe("Pipedrive deal ID, usually a placeholder"),
      properties,
    }),
    example: {
      deal_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:deal:id }}",
      properties: [{ name: "status", value: "won" }],
    },
    variables: "`deal`, `deal_owner`, `deal_person`, `deal_organization`: " + crmVariables,
  },
  {
    type: "salesforce_update_opportunity",
    summary: "Update fields of a Salesforce opportunity",
    integration: "salesforce",
    config: z.strictObject({
      opportunity_id: template.min(1).describe("Salesforce opportunity ID, usually a placeholder"),
      properties,
      selected_relationships: selectedRelationships,
    }),
    example: {
      opportunity_id: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:Opportunity:Id }}",
      properties: [{ name: "StageName", value: "Closed Won" }],
    },
    variables: "`Opportunity` and one group per selected relationship: " + crmVariables,
    // The builder treats the step as unfinished when the list is absent.
    prepare: (config) => ({ selected_relationships: [], ...config }),
  },
  {
    type: "quickbooks_create_invoice",
    summary: "Create a QuickBooks invoice, creating the customer and items when they do not exist",
    integration: "quickbooks",
    config: z.strictObject({
      customer_name: template
        .min(1)
        .describe("Customer display name; found or created by this name"),
      email: template.optional().describe("Customer and billing email"),
      phone_number: template.optional(),
      currency: template
        .optional()
        .describe("Currency code, e.g. USD; used when the customer is created"),
      items: z
        .array(
          z.strictObject({
            name: template.min(1).describe("Item name; found or created by this name"),
            type: z.enum(["Inventory", "NonInventory", "Service"]),
            quantity: template.min(1).describe('Quantity as a string, e.g. "10", or a placeholder'),
            amount: template
              .min(1)
              .describe('Unit amount as a string, e.g. "123.00", or a placeholder'),
            description: template.min(1).describe("Line description"),
            tax: template.min(1).describe("QuickBooks tax code, e.g. NON or TAX"),
          }),
        )
        .min(1),
    }),
    example: {
      customer_name: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Customer }}",
      email: "billing@example.com",
      currency: "USD",
      items: [
        {
          name: "Consulting",
          type: "Service",
          description: "Consulting hours",
          tax: "NON",
          quantity: "10",
          amount: "150.00",
        },
      ],
    },
    variables:
      "`invoice` (DocNumber, Balance, TxnDate, TotalAmt, DueDate), `customer` (name, value), `billing_address`, `shipping_address` and `meta_data`",
    notes: ["Every text value may contain placeholders.", "Names must not contain an apostrophe."],
  },
  {
    type: "zenegy_upsert_employee",
    summary: "Create or update an employee in Zenegy, matched by CPR number",
    integration: "zenegy",
    config: z
      .object({
        cpr: template.min(1).describe("CPR number as 10 digits without a dash, or a placeholder"),
        email: template.min(1).describe("Employee email, or a placeholder"),
        name: template.min(1).describe("Full name"),
        address: template.min(1).describe("Street address"),
        city: template.min(1),
        postal_number: template.min(1),
        salary_mode: z
          .enum(["0", "1", "2"])
          .optional()
          .describe("0 hourly paid, 1 fixed pay, 2 hourly and fixed combined"),
        salary_type: z
          .enum(["0", "1", "2", "3", "4", "5"])
          .optional()
          .describe(
            "0 default, 1 set salary, 2 hourly with holiday pay, 3 hourly without holiday pay, 4 casual worker, " +
              "5 set salary with holiday pay",
          ),
        salary_payout_period: z
          .enum(["0", "1", "2", "4"])
          .optional()
          .describe("0 default, 1 monthly in advance, 2 biweekly, 4 monthly in arrears"),
      })
      .catchall(z.union([template, z.number()]))
      .describe(
        "Other employee fields are optional: title, job_description, mobile_phone, language, employment_date, " +
          "ancinity_date, monthly_salary, monthly_salary_fixed_base, kr_rate, number_of_hours, " +
          "number_of_hours_fixed, number_of_working_days, iban, swift, reg_number, konto_number",
      ),
    example: {
      cpr: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:CPR }}",
      email: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Email }}",
      name: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Employee name }}",
      address: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Address }}",
      city: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:City }}",
      postal_number: "{{ 6fac9b82-cda1-4764-ac22-948acc399d00:document.data_fields:Postal code }}",
    },
    variables:
      "`employee` (name, email, cpr, title, address, city, postalNumber, employmentDate, zenegyEmployeeUID and the salary fields)",
  },
];
