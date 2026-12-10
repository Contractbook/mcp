import { z } from "zod";

import { placeholder, template } from "./common.js";

const noArgument = ["is_not_empty", "is_empty"];

const textOperators = [
  "is_equal_to",
  "is_not_equal_to",
  "contains",
  "does_not_contain",
  "starts_with",
  "regex_matches",
];

const optionOperators = ["is_equal_to", "is_not_equal_to", "contains"];

const dateOperators = ["is_after_date", "is_before_date", "is_exact_date"];

/** Operators that take one argument, per variable type; `is_empty` and `is_not_empty` take none. */
const oneArgumentOperators: Record<string, string[]> = {
  text: textOperators,
  number: [
    "is_equal_to",
    "is_not_equal_to",
    "is_greater_than",
    "is_greater_or_equal_to",
    "is_less_than",
    "is_less_or_equal_to",
  ],
  date: dateOperators,
  datetime: dateOperators,
  time: ["is_after_time", "is_before_time", "is_exact_time"],
  select: optionOperators,
  multiselect: optionOperators,
  singlechoice: optionOperators,
};

const booleanOperators = ["is_true", "is_false"];

const variableTypes = ["boolean", ...Object.keys(oneArgumentOperators)] as [string, ...string[]];

const operators = [
  ...new Set([...noArgument, ...booleanOperators, ...Object.values(oneArgumentOperators).flat()]),
] as [string, ...string[]];

function expectedArguments(variableType: string, operator: string): number | undefined {
  if (variableType === "boolean") {
    return booleanOperators.includes(operator) ? 0 : undefined;
  }
  if (noArgument.includes(operator)) {
    return 0;
  }
  return oneArgumentOperators[variableType]?.includes(operator) ? 1 : undefined;
}

interface Comparison {
  variable_type: string;
  operator: string;
  arguments: string[];
}

/** Publishing accepts operator and argument mismatches that then fail every run, so reject them here. */
export function checkComparison(value: Comparison, context: z.RefinementCtx): void {
  const expected = expectedArguments(value.variable_type, value.operator);
  if (expected === undefined) {
    context.addIssue({
      code: "custom",
      path: ["operator"],
      message: `${value.operator} cannot be used with a ${value.variable_type} variable`,
    });
  } else if (value.arguments.length !== expected) {
    context.addIssue({
      code: "custom",
      path: ["arguments"],
      message: `${value.operator} takes ${expected} argument(s)`,
    });
  }
}

export const comparisonShape = {
  variable_type: z
    .enum(variableTypes)
    .describe("Type of the compared variable, as reported with its placeholder"),
  operator: z
    .enum(operators)
    .describe(
      "text: is_equal_to, is_not_equal_to, contains, does_not_contain, starts_with, regex_matches. " +
        "number: is_equal_to, is_not_equal_to, is_greater_than, is_greater_or_equal_to, is_less_than, is_less_or_equal_to. " +
        "date and datetime: is_after_date, is_before_date, is_exact_date. " +
        "time: is_after_time, is_before_time, is_exact_time. " +
        "select, multiselect, singlechoice: is_equal_to, is_not_equal_to, contains. " +
        "boolean: only is_true, is_false. Every other type also has is_empty and is_not_empty",
    ),
  arguments: z
    .array(template.min(1))
    .describe(
      "One value to compare with, as a string that may contain placeholders (dates as YYYY-MM-DD, times as HH:MM:SS); " +
        "empty for is_true, is_false, is_empty and is_not_empty",
    ),
};

const condition = z
  .strictObject({
    variable_placeholder: placeholder.describe("The variable to test"),
    ...comparisonShape,
    continue_if_missing: z
      .boolean()
      .optional()
      .describe(
        "Treat a variable that no longer exists as an empty value instead of failing the run (default false)",
      ),
  })
  .superRefine(checkComparison);

// The API also runs nested groups, but the builder can neither show nor publish them, so they are left out.
export const conditionGroup = z.strictObject({
  operator: z
    .enum(["and", "or"])
    .describe("Whether all conditions must hold (and) or any one (or)"),
  conditions: z.array(condition).min(1),
  child_groups: z
    .array(z.never())
    .max(0)
    .describe("Always an empty list; nested groups are not supported"),
});
