import * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { evaluateLiteral, literalFromValue } from "../../util.js";

const binaryOperators = new Set(["+", "-", "*", "/", "%", "<<", ">>", ">>>", "|", "&", "^"]);
const unaryOperators = new Set(["+", "-", "~", "!"]);

/** Evaluation is shared with the static analysis service; this rule owns replacement policy. */
export const foldConstants = defineNodeRule<t.BinaryExpression | t.UnaryExpression, t.Expression>({
  id: "simplify.constants",
  phase: "simplify",
  nodeTypes: ["BinaryExpression", "UnaryExpression"],
  analyze(path) {
    if (path.isBinaryExpression() && !binaryOperators.has(path.node.operator)) return null;
    if (path.isUnaryExpression()) {
      if (!unaryOperators.has(path.node.operator)) return null;
      // This is already the canonical representation of negative zero.
      if (path.node.operator === "-" && t.isNumericLiteral(path.node.argument, { value: 0 })) return null;
    }
    const result = evaluateLiteral(path.node);
    if (!result.confident) return null;
    if (typeof result.value === "number" && !Number.isFinite(result.value)) return null;
    return literalFromValue(result.value);
  },
  rewrite(replacement, path) { path.replaceWith(replacement); },
});
