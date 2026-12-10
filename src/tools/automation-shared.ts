import { z } from "zod";

import { parsePlaceholder, placeholderPattern, type StepConfig } from "../automations/common.js";
import { checkComparison, comparisonShape } from "../automations/conditions.js";
import type {
  AutomationAction,
  AutomationStepVariables,
  AutomationVariable,
  ContractbookClient,
} from "../contractbook/client.js";
import { errorMessage } from "./shared.js";

export const configSchema = z.record(z.string(), z.unknown());

/**
 * What the tools advertise for `list_item_resolvers`. The full shape is checked by
 * parseListItemResolvers instead: spelled out as a schema it would be a fifth of the tool list,
 * which every conversation pays for whether or not it touches automations.
 */
export const listItemResolversInput = z
  .record(z.string(), z.record(z.string(), z.unknown()))
  .describe(
    "Needed only to use a field of a list item (e.g. a party's email). Each entry is keyed by a UUID you make up and picks " +
      "an item of one list, named as in available_variables (e.g. document.party); " +
      "reference a field of that item as `{{ list_item:<that UUID>:<step_id>:<list>:<field> }}`. " +
      'An entry is one of: {"type":"index","list_items_id":"<list>","index":1} (the item at that position, from 1), ' +
      '{"type":"all","list_items_id":"<list>"} (every item, joined with a comma), or ' +
      '{"type":"custom","list_items_id":"<list>","filter_by":"<field>","variable_type":"text","operator":"is_equal_to","arguments":["<value>"]} ' +
      "(the first item that matches; variable types and operators as in only_continue_if).",
  );

const listItemsId = z.string().min(1);

const listItemResolversSchema = z.record(
  // Callers make these IDs up, so any UUID-shaped key is accepted, as the API does.
  z.guid(),
  z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("index"),
      list_items_id: listItemsId,
      index: z.number().int().min(1),
    }),
    z.strictObject({
      type: z.literal("all"),
      list_items_id: listItemsId,
    }),
    z
      .strictObject({
        type: z.literal("custom"),
        list_items_id: listItemsId,
        filter_by: z.string().min(1),
        ...comparisonShape,
        variable_type: z.enum(["text", "number", "date", "datetime", "time", "boolean"]),
      })
      .superRefine(checkComparison),
  ]),
);

export type ListItemResolvers = z.infer<typeof listItemResolversSchema>;

export function parseListItemResolvers(input: unknown): ListItemResolvers | undefined {
  if (input === undefined) {
    return undefined;
  }
  const result = listItemResolversSchema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid list_item_resolvers:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Runs tasks that share a key one after another. A client may call a tool several times at once, and
 * steps that read an automation before changing it would otherwise all act on the same stale read.
 */
export function inSequence<Result>(key: string, task: () => Promise<Result>): Promise<Result> {
  const result = (queues.get(key) ?? Promise.resolve()).then(task, task);
  const settled = result.catch(() => undefined);
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) {
      queues.delete(key);
    }
  });
  return result;
}

export function automationUrl(appUrl: string, automationId: string | undefined) {
  return automationId ? `${appUrl}/automations-hub#automation-builder=${automationId}` : undefined;
}

// A type alias, not an interface: the SDK's result type has an index signature.
export type ToolResult = {
  isError?: boolean;
  content: { type: "text"; text: string }[];
};

export function jsonResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function errorResult(error: unknown): ToolResult {
  return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
}

export function formatAction(action: AutomationAction) {
  return {
    id: action.id,
    type: action.type,
    name: action.name ?? undefined,
    position: action.action_order,
  };
}

interface Field {
  field?: string;
  type?: string;
  label?: string;
  options?: (string | undefined)[];
}

interface Variable extends Field {
  placeholder?: string;
}

interface List {
  source?: string;
  label?: string;
  fields: Field[];
}

/** The values one earlier step offers to an action. */
export interface StepVariables {
  step_id?: string;
  step?: string;
  type?: string;
  name?: string;
  variables: Variable[];
  lists: List[];
  tables: List[];
}

function field(variable: AutomationVariable): Field {
  return {
    field: variable.id,
    type: variable.type,
    label: variable.label ?? undefined,
    options: variable.options?.map((option) => option.value),
  };
}

function collect(variables: AutomationVariable[], step: StepVariables): void {
  for (const variable of variables) {
    if (variable.type === "list_items" || variable.type === "list_source") {
      const fields = variable.type === "list_items" ? variable.variables : variable.properties;
      (variable.type === "list_items" ? step.lists : step.tables).push({
        source: variable.source,
        label: variable.label ?? undefined,
        fields: (fields ?? []).map(field),
      });
    } else if (variable.variables) {
      collect(variable.variables, step);
    } else {
      step.variables.push({ ...field(variable), placeholder: variable.placeholder });
    }
  }
}

function stepVariables(envelope: AutomationStepVariables): StepVariables {
  const step: StepVariables = {
    step_id: envelope.id,
    step: envelope.entity,
    type: envelope.type,
    name: envelope.name ?? undefined,
    variables: [],
    lists: [],
    tables: [],
  };
  collect(envelope.variables ?? [], step);
  return step;
}

export type AvailableVariables = StepVariables[] | { error: string };

/**
 * The variables an action can use. By the time this runs the action is already saved,
 * so a failure is reported in the result, not thrown.
 */
export async function loadVariables(
  client: ContractbookClient,
  automationId: string,
  actionId: string | undefined,
): Promise<AvailableVariables> {
  try {
    const response = await client.getAutomationVariables(automationId, actionId ?? "");
    return (response.variables ?? []).map(stepVariables);
  } catch (error) {
    return { error: `Could not load the available variables: ${errorMessage(error)}` };
  }
}

const variablesUsage =
  "Write a value as `{{ <step_id>:<group>:<field> }}`: a step's step_id, a key of its `variables`, and a field under that key. " +
  "A field of a list item needs a list_item_resolvers entry that picks the item, " +
  "and is written `{{ list_item:<resolver UUID>:<step_id>:<list>:<field> }}`.";

function withoutStepId(source: string | undefined, stepId: string | undefined) {
  return source?.startsWith(`${stepId}:`) ? source.slice(`${stepId}:`.length) : source;
}

function presentStep(step: StepVariables) {
  const groups: Record<string, Field[]> = {};
  const other: Variable[] = [];
  for (const { placeholder, ...rest } of step.variables) {
    const parts = placeholder === undefined ? undefined : parsePlaceholder(placeholder);
    if (parts && parts.stepId === step.step_id && !parts.resolverId) {
      (groups[parts.entity] ??= []).push({ ...rest, field: parts.field });
    } else {
      // Not in the usual form, so it is passed on whole instead of being taken apart.
      other.push({ placeholder, ...rest });
    }
  }
  return {
    step_id: step.step_id,
    step: step.step,
    type: step.type,
    name: step.name,
    variables: groups,
    ...(other.length > 0 && { other_variables: other }),
    ...(step.lists.length > 0 && {
      lists: step.lists.map(({ source, ...list }) => ({
        list: withoutStepId(source, step.step_id),
        ...list,
      })),
    }),
    // A table is used whole, by its source, as the source of a dynamic table.
    ...(step.tables.length > 0 && { tables: step.tables }),
  };
}

/**
 * Lists each field once under its step and group and states the placeholder form once.
 * Spelling out every placeholder made this several times larger, and it is sent with every added action.
 */
export function presentVariables(available: AvailableVariables) {
  if (!Array.isArray(available)) {
    return available;
  }
  return {
    usage: variablesUsage,
    example: available.flatMap((step) => step.variables).find((item) => item.placeholder)
      ?.placeholder,
    steps: available.map(presentStep),
  };
}

function stringsIn(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringsIn);
  }
  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap(stringsIn);
  }
  return [];
}

function placeholdersIn(config: StepConfig): string[] {
  return stringsIn(config).flatMap((text) => text.match(placeholderPattern) ?? []);
}

const OPENED_PLACEHOLDER = /\{\{(?:(?!\}\}).)*(?:\}\})?/gs;

/** What is left of `{{ ... }}` once the well-formed placeholders are taken out: the API sends it as literal text. */
function malformedPlaceholdersIn(config: StepConfig): string[] {
  const found = stringsIn(config).flatMap(
    (text) => text.replace(placeholderPattern, "").match(OPENED_PLACEHOLDER) ?? [],
  );
  return [...new Set(found.map((text) => text.slice(0, 120)))];
}

export function hasPlaceholders(config: StepConfig): boolean {
  return placeholdersIn(config).length > 0;
}

/**
 * A list placeholder whose resolver is missing resolves to an empty value without any error,
 * so it is rejected before anything is saved.
 */
export function checkListItemPlaceholders(
  config: StepConfig,
  resolvers: Record<string, { list_items_id?: unknown }>,
): void {
  for (const candidate of placeholdersIn(config)) {
    const parts = parsePlaceholder(candidate);
    if (!parts?.resolverId) {
      continue;
    }
    const resolver = resolvers[parts.resolverId];
    if (!resolver) {
      throw new Error(`${candidate} uses a resolver that is missing from list_item_resolvers`);
    }
    if (resolver.list_items_id !== parts.entity) {
      throw new Error(
        `${candidate} reads the list ${parts.entity}, but its resolver has list_items_id ${String(resolver.list_items_id)}`,
      );
    }
  }
}

/** Placeholders in a config that are not among the variables the API reports for the action. */
function findUnverifiedPlaceholders(config: StepConfig, available: StepVariables[]): string[] {
  const known = new Set(
    available.flatMap((step) => step.variables.map((item) => item.placeholder)),
  );
  const listFields = new Set(
    available.flatMap((step) =>
      step.lists.flatMap((list) => list.fields.map((item) => `${list.source}:${item.field}`)),
    ),
  );

  const unverified = placeholdersIn(config).filter((candidate) => {
    const parts = parsePlaceholder(candidate);
    return parts?.resolverId
      ? !listFields.has(`${parts.stepId}:${parts.entity}:${parts.field}`)
      : !known.has(candidate);
  });
  return [...new Set(unverified)];
}

const DATA_FIELDS = "document.data_fields";

/**
 * The steps whose variables are worth showing next to the unverified placeholders: every step when a
 * placeholder names none of them, and otherwise the steps named. A data field of a step that lists
 * no data fields at all (its documents are not tied to one template) has nothing to be compared with.
 */
function stepsToReview(unverified: string[], available: StepVariables[]): StepVariables[] {
  const stepIds = new Set<string>();
  for (const candidate of unverified) {
    const parts = parsePlaceholder(candidate);
    const step = available.find((item) => item.step_id === parts?.stepId);
    if (!parts || !step) {
      return available;
    }
    const listsDataFields = step.variables.some(
      (item) => parsePlaceholder(item.placeholder ?? "")?.entity === DATA_FIELDS,
    );
    if (parts.resolverId || parts.entity !== DATA_FIELDS || listsDataFields) {
      stepIds.add(parts.stepId);
    }
  }
  return available.filter((step) => step.step_id !== undefined && stepIds.has(step.step_id));
}

const unverifiedPlaceholdersNote =
  "These placeholders are not among the variables Contractbook reports for this action. " +
  "A `document.data_fields` placeholder still resolves at run time when the document has a data field with that name. " +
  "Any other unknown placeholder resolves to an empty value, or fails the run in only_continue_if and transform_data. " +
  "Correct any mistake with configure_automation_action.";

const malformedPlaceholdersNote =
  "These look like placeholders but are not in the form `{{ <step_id>:<group>:<field> }}`, with a real step ID and " +
  "the spaces inside the braces, so Contractbook uses them as literal text. " +
  "Correct them with configure_automation_action unless the braces are meant literally.";

function reviewAgainst(config: StepConfig, available: AvailableVariables | undefined) {
  if (available === undefined) {
    return {};
  }
  if (!Array.isArray(available)) {
    return { available_variables: available };
  }
  const unverified = findUnverifiedPlaceholders(config, available);
  if (unverified.length === 0) {
    return {};
  }
  const steps = stepsToReview(unverified, available);
  return {
    unverified_placeholders: unverified,
    unverified_placeholders_note: unverifiedPlaceholdersNote,
    ...(steps.length > 0 && { available_variables: presentVariables(steps) }),
  };
}

/**
 * What a result says about the placeholders of a saved config: nothing when they all check out.
 * `available` is undefined when the config has no placeholders and the variables were not loaded.
 */
export function reviewPlaceholders(config: StepConfig, available: AvailableVariables | undefined) {
  const malformed = malformedPlaceholdersIn(config);
  return {
    ...(malformed.length > 0 && {
      malformed_placeholders: malformed,
      malformed_placeholders_note: malformedPlaceholdersNote,
    }),
    ...reviewAgainst(config, available),
  };
}
