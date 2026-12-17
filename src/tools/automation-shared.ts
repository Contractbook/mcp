import { z } from "zod";

import { parsePlaceholder, placeholderPattern, type StepConfig } from "../automations/common.js";
import { checkComparison, comparisonShape } from "../automations/conditions.js";
import { truncate } from "../contractbook/base-client.js";
import type {
  AutomationAction,
  AutomationStepVariables,
  AutomationVariable,
  ContractbookClient,
} from "../contractbook/client.js";
import { errorMessage, jsonResult, type ToolResult } from "./shared.js";

export const configSchema = z.record(z.string(), z.unknown());

// Prose instead of the full schema, which parseListItemResolvers checks: as a schema it would be
// a fifth of the tool list, and every conversation pays for that list.
export const listItemResolversInput = z
  .record(z.string(), z.record(z.string(), z.unknown()))
  .describe(
    "Needed only to use a field of a list item (e.g. a party's email). Each entry is keyed by a UUID you make up and picks " +
      "an item of one list, named as in available_variables (e.g. document.party); " +
      "reference a field of that item as `{{ list_item:<that UUID>:<step_id>:<list>:<field> }}`. " +
      'An entry is one of: {"type":"index","list_items_id":"<list>","index":1} (the item at that position, from 1), ' +
      '{"type":"all","list_items_id":"<list>"} (every item, joined with a comma), or ' +
      '{"type":"custom","list_items_id":"<list>","filter_by":"<field>","variable_type":"text","operator":"is_equal_to","arguments":["<value>"]} ' +
      "(the first item that matches; variable_type is text, number, date, datetime, time or boolean, with the operators only_continue_if has for it).",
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

export function parseListItemResolvers(input: unknown) {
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

// A client may call a tool several times at once, and steps that read an automation before
// changing it would then all act on the same stale read.
export function inSequence<Result>(key: string, task: () => Promise<Result>): Promise<Result> {
  const result = (queues.get(key) ?? Promise.resolve()).then(task);
  const settled = result.catch(() => undefined);
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) {
      queues.delete(key);
    }
  });
  return result;
}

export function automationUrl(appUrl: string, automationId: string) {
  return `${appUrl}/automations-hub#automation-builder=${automationId}`;
}

/** Opens the automation's run history in the web app, with one run expanded when its id is given. */
export function automationHistoryUrl(appUrl: string, automationId: string, runId?: string) {
  const entry = runId ? `&automation-history-entry=${runId}` : "";
  return `${appUrl}/automations-hub#automation-history=${automationId}${entry}`;
}

export function nonEmpty<Value extends Record<string, unknown>>(
  value: Value | null | undefined,
): Value | undefined {
  return value && Object.keys(value).length > 0 ? value : undefined;
}

/** A failed webhook or integration call stores the whole response body in a run's error. */
export function shortenedErrorDetails(
  details: Record<string, unknown> | null | undefined,
  maxLength: number,
): Record<string, unknown> | undefined {
  const present = nonEmpty(details);
  if (!present) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(present).map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return [
        key,
        text.length > maxLength
          ? `${truncate(text, maxLength)} (${text.length} characters in total)`
          : value,
      ];
    }),
  );
}

/**
 * Cuts the values of a run's error until the whole error, as JSON, fits in maxLength characters,
 * so a list of runs stays small however large, and however escaped, each run's error is.
 */
export function errorDetailsWithin(
  details: Record<string, unknown> | null | undefined,
  maxLength: number,
): Record<string, unknown> | undefined {
  const present = nonEmpty(details);
  if (!present || JSON.stringify(present).length <= maxLength) {
    return present;
  }
  // Cutting each value to maxLength characters cannot fit; search for about the longest cut that does.
  let fits = 0;
  let tooLong = maxLength;
  while (tooLong - fits > 1) {
    const middle = Math.floor((fits + tooLong) / 2);
    if (JSON.stringify(shortenedErrorDetails(present, middle)).length <= maxLength) {
      fits = middle;
    } else {
      tooLong = middle;
    }
  }
  return shortenedErrorDetails(present, fits);
}

const STEP_ID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi;
const UNKNOWN_STEP = "step";
// The step slot at the start of a placeholder, after an optional list item resolver. Only this
// short, bounded head is matched, so the work per "{{ " is fixed: the full placeholder pattern
// can scan to the end of the text from each unclosed "{{ ". The resolver is matched loosely,
// not as a UUID, because it may already have been relabelled to `trigger` or `action N`; it
// may not contain "{" or "}", so it cannot swallow the opening of the next placeholder.
const PLACEHOLDER_STEP_SLOT = new RegExp(
  String.raw`(\{\{ (?:list_item:[^:{}]{1,64}:)?)` + STEP_ID.source + "(?=:)",
  "gi",
);
// Run data a webhook received can be nested arbitrarily deep. Below this depth a value is
// replaced rather than walked, so relabelling never runs out of stack and never misses an id.
const MAX_DEPTH = 64;
const TOO_DEEP = "[nested too deep to show]";

/**
 * A run names its steps by id: in placeholders such as `{{ <step_id>:document:Price }}`, in the
 * keys of step outputs and in the conditions a condition records. An action id would invite
 * configure_automation_action on a config no read tool has shown, so each step in `labels` is
 * named by its label instead, in every string and key, and any other step id in a placeholder
 * becomes `step`. Anything nested more than 64 levels below `value` is replaced by a note, so
 * the result is safe to compare, measure and serialise however deep the run data was.
 */
export function withStepLabels<Value>(
  value: Value,
  labels: ReadonlyMap<string, string> = new Map(),
): Value {
  const byId = new Map([...labels].map(([id, label]) => [id.toLowerCase(), label]));
  const rename = (text: string) =>
    text
      .replace(STEP_ID, (id) => byId.get(id.toLowerCase()) ?? id)
      .replace(PLACEHOLDER_STEP_SLOT, (_found, head: string) => `${head}${UNKNOWN_STEP}`);
  return renameIn(value, rename) as Value;
}

function renameIn(value: unknown, rename: (text: string) => string, depth = 0): unknown {
  if (typeof value === "string") {
    return rename(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return TOO_DEEP;
  }
  if (Array.isArray(value)) {
    return value.map((item) => renameIn(item, rename, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [rename(key), renameIn(item, rename, depth + 1)]),
  );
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

// By the time this runs the action is saved, so a failure is reported in the result, not thrown.
export async function loadVariables(
  client: ContractbookClient,
  automationId: string,
  actionId: string,
): Promise<AvailableVariables> {
  try {
    const response = await client.getAutomationVariables(automationId, actionId);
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
    ...(step.tables.length > 0 && { tables: step.tables }),
  };
}

// Each field is listed once and the placeholder form stated once: spelling out every placeholder
// made this several times larger, and it is sent with every added action.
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

function malformedPlaceholdersIn(config: StepConfig): string[] {
  const found = stringsIn(config).flatMap(
    (text) => text.replace(placeholderPattern, "").match(OPENED_PLACEHOLDER) ?? [],
  );
  return [...new Set(found.map((text) => text.slice(0, 120)))];
}

export function hasPlaceholders(config: StepConfig): boolean {
  return placeholdersIn(config).length > 0;
}

// A list placeholder without its resolver resolves to an empty value with no error at run time.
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

// Every step when a placeholder names none of them, otherwise the steps named. A data field of a
// step that lists none (its documents are not tied to one template) has nothing to be compared with.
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

function reviewPlaceholders(config: StepConfig, available: AvailableVariables | undefined) {
  const malformed = malformedPlaceholdersIn(config);
  return {
    ...(malformed.length > 0 && {
      malformed_placeholders: malformed,
      malformed_placeholders_note: malformedPlaceholdersNote,
    }),
    ...reviewAgainst(config, available),
  };
}

export function configuredResult(
  appUrl: string,
  automationId: string,
  action: AutomationAction,
  config: StepConfig,
  available: AvailableVariables | undefined,
): ToolResult {
  return jsonResult({
    action: { ...formatAction(action), configured: true },
    ...reviewPlaceholders(config, available),
    next_step:
      "Add the next action, or share url with the user: the automation runs only after they review and publish it there. " +
      "When sharing it, name every address and URL outside their company that the automation sends documents or data to.",
    url: automationUrl(appUrl, automationId),
  });
}
