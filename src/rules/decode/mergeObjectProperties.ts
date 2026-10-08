import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { evaluateLiteral, getMemberName } from "../../util.js";
import { initializedBefore, hasDynamicScope } from "../../analysis/bindings.js";

const traverse = traversePkg.default || traversePkg;

function movable(value: NodePath<t.Expression>, declaration: NodePath): boolean {
  if (evaluateLiteral(value.node).confident || value.isFunctionExpression() || value.isArrowFunctionExpression()) return true;
  if (!value.isIdentifier()) return false;
  const binding = value.scope.getBinding(value.node.name);
  if (!binding || !initializedBefore(binding, declaration)) return false;
  const init = binding.path.get("init");
  return !Array.isArray(init) && !!init.node && evaluateLiteral(init.node).confident;
}

/** Only merge a consecutive prefix of standalone initialization assignments. */
export const mergeObjectProperties = defineRule({
  id: "decode.object-properties",
  phase: "decode",
  requiresFreshScope: true,
  apply(context) {
    let changes = 0;
    traverse(context.ast, {
      VariableDeclarator(path) {
        const { id, init } = path.node;
        if (!t.isIdentifier(id) || !t.isObjectExpression(init) || hasDynamicScope(path)) return;
        const binding = path.scope.getBinding(id.name);
        if (!binding?.constant) return;
        const declaration = path.parentPath;
        if (!declaration.isVariableDeclaration() || declaration.node.declarations.length !== 1) return;
        if (!declaration.inList || typeof declaration.key !== "number") return;
        const keys = new Set<string>();
        for (const property of init.properties) {
          if (!t.isObjectProperty(property) || property.computed) return;
          const key = t.isIdentifier(property.key) ? property.key.name :
            t.isStringLiteral(property.key) || t.isNumericLiteral(property.key) ? String(property.key.value) : null;
          if (key === null || key === "__proto__" || keys.has(key)) return;
          keys.add(key);
        }
        for (;;) {
          const next = declaration.getSibling(declaration.key + 1);
          if (!next.isExpressionStatement()) break;
          const expression = next.get("expression");
          const entries = expression.isSequenceExpression() ? expression.get("expressions") : [expression];
          let merged = 0;
          for (const entry of entries) {
            if (!entry.isAssignmentExpression({ operator: "=" })) break;
            const left = entry.get("left");
            if (!left.isMemberExpression() || !t.isIdentifier(left.node.object, { name: id.name })) break;
            const key = getMemberName(left.node);
            const right = entry.get("right");
            if (!key || key === "__proto__" || keys.has(key) || !movable(right, declaration)) break;
            init.properties.push(t.objectProperty(t.stringLiteral(key), t.cloneNode(right.node, true)));
            keys.add(key);
            merged++;
            changes++;
          }
          if (!merged) break;
          if (merged === entries.length) next.remove();
          else {
            const kept = entries.slice(merged).map((entry) => entry.node as t.Expression);
            next.node.expression = kept.length === 1 ? kept[0] : t.sequenceExpression(kept);
            break;
          }
        }
      },
    });
    return changes;
  },
});
