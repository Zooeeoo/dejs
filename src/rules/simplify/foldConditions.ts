import * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { evaluateLiteral } from "../../util.js";
import { containsFunctionDeclaration, hoistedDeclarations } from "../../analysis/controlFlow.js";

interface ConditionReplacement {
  replacement: t.Expression | t.Statement | null;
  hoisted?: t.VariableDeclaration | null;
}

export const foldConditions = defineNodeRule<t.IfStatement | t.ConditionalExpression, ConditionReplacement>({
  id: "simplify.conditions",
  phase: "simplify",
  nodeTypes: ["IfStatement", "ConditionalExpression"],
  analyze(path) {
    const result = evaluateLiteral(path.node.test);
    if (!result.confident) return null;
    if (path.isIfStatement()) {
      // Sloppy-mode block functions have Annex B semantics; leave them intact.
      if (containsFunctionDeclaration(path.node)) return null;
      const replacement = result.value ? path.node.consequent : path.node.alternate ?? null;
      const discarded = result.value ? path.node.alternate : path.node.consequent;
      return { replacement, hoisted: discarded ? hoistedDeclarations([discarded]) : null };
    }
    if (path.isConditionalExpression()) return { replacement: result.value ? path.node.consequent : path.node.alternate };
    return null;
  },
  rewrite({ replacement, hoisted }, path) {
    if (hoisted) {
      path.replaceWith(t.blockStatement([
        hoisted,
        ...(replacement ? [t.cloneNode(replacement, true) as t.Statement] : []),
      ]));
    } else if (!replacement) path.remove();
    else path.replaceWith(t.cloneNode(replacement, true));
  },
});
