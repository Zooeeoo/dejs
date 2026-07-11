import type * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { literalFromValue } from "../../util.js";

export const foldKnownCalls = defineNodeRule<t.CallExpression, t.Expression>({
  id: "decode.known-calls",
  phase: "decode",
  nodeTypes: "CallExpression",
  analyze(path, context) {
    const result = context.analysis.values.resolve(path);
    if (!result.confident || !result.replaceable) return null;
    if (typeof result.value !== "string" && typeof result.value !== "number" && typeof result.value !== "boolean" && result.value !== null) return null;
    return literalFromValue(result.value);
  },
  rewrite(replacement, path) {
    path.replaceWith(replacement);
  },
});
