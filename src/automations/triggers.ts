import { randomUUID } from "node:crypto";

import { z } from "zod";

import {
  documentScope,
  documentVariables,
  draftScope,
  selectedRelationships,
  type StepDefinition,
  variableLabel,
} from "./common.js";

const taskTypes = [
  "any",
  "approval",
  "renewal",
  "review",
  "obligation",
  "update",
  "milestone",
  "expiration",
  "inform",
  "other",
] as const;

const taskType = z
  .tuple([z.enum(taskTypes)])
  .describe("A one-element list with the task type to react to; use any for every type");

const definitionId = z
  .union([z.literal("ANY_DEFINITION"), z.uuid()], { error: "must be ANY_DEFINITION or a UUID" })
  .describe(
    "ANY_DEFINITION for every data field, or a data field definition ID. " +
      "That is not the data field id get_template returns, and no tool here lists definition IDs: a wrong ID is saved and published and never fires. " +
      "Unless the user gives the definition ID, use ANY_DEFINITION and narrow by the data field's name with an only_continue_if action",
  );

const taskVariables =
  "`task` (id, title, description, type, due_date), the `task.assignee` and `task.follower` lists " +
  "(full_name, email), and " +
  documentVariables;

const webhookVariable = z.strictObject({
  label: variableLabel.describe(
    "Variable name, unique within the trigger; becomes `{{ <trigger_id>:webhook:<label> }}`",
  ),
  field_path: z
    .string()
    .regex(/^[\w-]+(?:\.[\w-]+|\[\d+\])*$/)
    .describe(
      "Path to a single value in the JSON body, e.g. data.items[0].name; objects and arrays are not supported",
    ),
});

const salesforceObjectTypes = [
  "Opportunity",
  "Account",
  "Contact",
  "Order",
  "Quote",
  "SBQQ__Quote__c",
] as const;

const crmVariables =
  "the record's own fields and its related records, loaded from the CRM; read them from add_automation_action";

export const triggers: StepDefinition[] = [
  {
    type: "contract_signed",
    summary: "A contract is signed, by every party or by each one",
    config: documentScope({
      signature_level: z
        .enum(["final", "every"])
        .optional()
        .describe(
          "final (default) fires once the last party has signed; every fires on each signature",
        ),
    }),
    example: {
      document_level: "from_template",
      template_id: "1e013958-867e-43fb-8210-c98ab139beb6",
      signature_level: "final",
    },
    variables: documentVariables,
  },
  {
    type: "contract_viewed",
    summary: "A party other than the owner opens a contract for the first time",
    config: documentScope({}),
    example: { document_level: "all" },
    variables:
      "`opening_party` (type, email, reference, name, title, number, address, representative) and " +
      documentVariables,
  },
  {
    type: "sent_for_signature",
    summary: "A document is sent for signature",
    config: documentScope({}),
    example: { document_level: "all" },
    variables: documentVariables,
  },
  {
    type: "draft_created",
    summary: "A draft is created",
    config: draftScope,
    example: { draft_level: "from_template", template_id: "1e013958-867e-43fb-8210-c98ab139beb6" },
    variables: documentVariables,
  },
  {
    type: "draft_updated",
    summary: "A draft is saved; this fires on every save, so it can run many times per draft",
    config: draftScope,
    example: { draft_level: "all" },
    variables: documentVariables,
  },
  {
    type: "data_field_updated",
    summary: "The value of a data field changes on a document",
    config: documentScope({ definition_id: definitionId }),
    example: { document_level: "all", definition_id: "ANY_DEFINITION" },
    variables: "`data_field` (id, name, type, value, previous_value) and " + documentVariables,
  },
  {
    type: "data_field_date_reached",
    summary: "The date held in a date data field is today; checked once a day",
    config: documentScope({ definition_id: definitionId }),
    example: { document_level: "all", definition_id: "ANY_DEFINITION" },
    variables: "`data_field` (id, name, type, value) and " + documentVariables,
    notes: ["Only date data fields ever fire this trigger."],
  },
  {
    type: "task_is_done",
    summary: "A task on a document is completed",
    config: documentScope({
      task_type: taskType,
      start_when: z
        .enum(["at_least_one_task_done", "all_tasks_done"])
        .describe(
          "at_least_one_task_done fires for each completed task; all_tasks_done fires once no matching task is left open on the document",
        ),
    }),
    example: {
      document_level: "all",
      task_type: ["approval"],
      start_when: "at_least_one_task_done",
    },
    variables: "`task` also has completed_date. " + taskVariables,
    notes: ["The automation's owner must be an assignee or follower of the task."],
  },
  {
    type: "task_due_date_reached",
    summary: "A task's due date is today; checked once a day",
    config: documentScope({
      task_type: taskType,
      trigger_on_completed: z
        .boolean()
        .optional()
        .describe("Also fire for tasks that are already completed (default false)"),
    }),
    example: { document_level: "all", task_type: ["renewal"] },
    variables: taskVariables,
    notes: ["The automation's owner must be an assignee or follower of the task."],
  },
  {
    type: "contract_verified_ai",
    summary: "The AI-extracted data of an imported contract is verified",
    config: z.strictObject({}),
    example: {},
    variables:
      "`document` (id, title, state, sc_parties, document_url, date), `document.data_fields` and " +
      "`document_owner` (id, full_name, email)",
    notes: ["Fires for every imported contract the user can access; it cannot be narrowed."],
  },
  {
    type: "drafter_questionnaire_completed",
    summary: "A form (questionnaire) is submitted",
    config: z.strictObject({
      questionnaire_id: z.uuid().describe("ID of the form, from list_forms"),
    }),
    example: { questionnaire_id: "7b0b8a52-8c26-4f0e-9d5c-2f3f8f1f8c11" },
    variables:
      "`questionnaire` (questionnaire_title, questionnaire_user_email, answers_id, completed_at) and " +
      "one group per form step with a variable per question; read them from add_automation_action",
    notes: [
      "To turn a submission into a document, follow with create_draft and put the answers into its title, parties and data fields.",
    ],
  },
  {
    type: "webhook_trigger",
    summary: "An HTTP POST arrives at a URL generated for this automation",
    config: z.strictObject({
      variables: z
        .array(webhookVariable)
        .refine(
          (variables) => new Set(variables.map((item) => item.label)).size === variables.length,
          "labels must be unique",
        )
        .describe("Values to read from the JSON body of the request; may be empty"),
    }),
    example: {
      variables: [{ label: "customer_email", field_path: "data.customer.email" }],
    },
    variables: "`webhook`, one text variable per configured label",
    notes: [
      "The URL to POST to is generated on creation and returned as `url` in the trigger's config; share it with the user.",
      "Anyone who knows the URL can start the automation.",
      "The company's plan must include webhooks for automations; without it publishing fails with integration_no_permissions.",
    ],
    prepare: (config, { apiBaseUrl }) => {
      const webhookId = randomUUID();
      return {
        ...config,
        webhook_id: webhookId,
        url: `${apiBaseUrl}/automations/webhooks/contractbook/${webhookId}`,
      };
    },
  },
  {
    type: "hubspot_deal_stage_changed",
    summary: "A HubSpot deal moves to a given stage",
    integration: "hubspot",
    config: z.strictObject({
      stage_id: z
        .string()
        .min(1)
        .describe("HubSpot deal stage ID (the internal ID, not the label); ask the user for it"),
    }),
    example: { stage_id: "contractsent" },
    variables: "`deal`, `deal_owner`, `deal_company`, the `deal_contact` list: " + crmVariables,
  },
  {
    type: "hubspot_contractbook_automation_triggered",
    summary: "A user starts the automation from the Contractbook card on a HubSpot deal or company",
    integration: "hubspot",
    config: z.strictObject({
      object_type: z.enum(["deal", "company"]).describe("HubSpot record the card is shown on"),
    }),
    example: { object_type: "deal" },
    variables:
      "for a deal `deal`, `deal_owner`, `deal_company` and the `deal_contact` list; " +
      "for a company `company`, `company_owner` and the `company_deal` and `company_contact` lists: " +
      crmVariables,
  },
  {
    type: "pipedrive_deal_stage_changed",
    summary: "A Pipedrive deal moves to a given stage",
    integration: "pipedrive",
    config: z.strictObject({
      stage_id: z.number().int().describe("Pipedrive stage ID, as a number; ask the user for it"),
    }),
    example: { stage_id: 3 },
    variables: "`deal`, `deal_owner`, `deal_person`, `deal_organization`: " + crmVariables,
  },
  {
    type: "salesforce_opportunity_stage_changed",
    summary: "A Salesforce opportunity enters a given stage",
    integration: "salesforce",
    config: z.strictObject({
      stage_name: z
        .string()
        .min(1)
        .describe("Opportunity StageName picklist value, e.g. Closed Won"),
      selected_relationships: selectedRelationships,
    }),
    example: { stage_name: "Closed Won", selected_relationships: ["Owner", "Account"] },
    // The builder treats the step as unfinished when the list is absent.
    prepare: (config) => ({ selected_relationships: [], ...config }),
    variables:
      "`Opportunity` and a group per selected relationship, e.g. `OpportunityOwner`, `OpportunityAccount`, `OpportunityContact`, `RecordType`: " +
      crmVariables,
  },
  {
    type: "salesforce_flow_executed",
    summary: "A Salesforce flow runs the automation for one record",
    integration: "salesforce",
    config: z.strictObject({
      object_type: z.enum(salesforceObjectTypes).describe("Salesforce object the flow runs on"),
      record_type_ids: z
        .array(z.string())
        .optional()
        .describe("Only run for records of these record type IDs; any record type by default"),
      selected_relationships: selectedRelationships,
    }),
    example: { object_type: "Opportunity", selected_relationships: ["Owner", "Account"] },
    // The builder treats the step as unfinished when the list is absent.
    prepare: (config) => ({ selected_relationships: [], ...config }),
    variables:
      "the record's own group, a group per selected relationship and the `selected_file` list, under the names add_automation_action reports: " +
      crmVariables,
    notes: ["To restrict by record_type_ids, also include RecordType in selected_relationships."],
  },
];
