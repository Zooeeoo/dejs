import * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { evaluateLiteral } from "../../util.js";

interface ConditionReplacement {
  replacement: t.Expression | t.Statement | null;
}

export const foldConditions = defineNodeRule<t.IfStatement | t.ConditionalExpression, ConditionReplacement>({
  id: "simplify.conditions",
  phase: "simplify",
  nodeTypes: ["IfStatement", "ConditionalExpression"],
  analyze(path) {
    if (path.isIfStatement()) {
      const result = evaluateLiteral(path.node.test);
      if (!result.confident) return null;
      return { replacement: result.value ? path.node.consequent : path.node.alternate ?? null };
    }
    if (path.isConditionalExpression()) {
      const result = evaluateLiteral(path.node.test);
      if (!result.confident) return null;
      return { replacement: result.value ? path.node.consequent : path.node.alternate };
    }
    return null;
  },
  rewrite({ replacement }, path) {
    if (!replacement) path.remove();
    else path.replaceWith(t.cloneNode(replacement, true));
  },
});
