import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { Binding, NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { discoverRuntimeTables } from "../../analysis/runtimeTables.js";
import { createRuntimeTableResolver } from "../../analysis/runtimeTableAliases.js";
import { hasDynamicScope } from "../../analysis/bindings.js";

const traverse = traversePkg.default || traversePkg;

/** Explicitly trusted table snapshots; retain initialization and array mutations. */
export const foldRuntimeTables = defineRule({
  id: "decode.runtime-tables",
  phase: "decode",
  requiresFreshScope: true,
  apply(context) {
    const discovered = discoverRuntimeTables(context.ast, context.fingerprint);
    if (!discovered?.tables.size) return 0;
    const lookup = createRuntimeTableResolver(discovered);
    const gridValue = (path: NodePath<t.Node | null | undefined>): number | null => {
      if (!path.isMemberExpression() || !path.node.computed || !t.isNumericLiteral(path.node.property)) return null;
      const row = path.get("object");
      if (!row.isMemberExpression() || !row.node.computed || !t.isNumericLiteral(row.node.property)) return null;
      const call = row.get("object");
      if (!call.isCallExpression() || call.node.arguments.length) return null;
      const table = lookup(call.get("callee"));
      return table?.references?.[row.node.property.value]?.[path.node.property.value] ?? null;
    };
    const states = new Set<Binding>();
    traverse(context.ast, {
      VariableDeclarator(path) {
        if (!t.isIdentifier(path.node.id) || gridValue(path.get("init")) === null || hasDynamicScope(path)) return;
        const binding = path.scope.getBinding(path.node.id.name);
        if (binding) states.add(binding);
      },
    });
    const stateBinding = (path: NodePath) => path.isIdentifier() ? path.scope.getBinding(path.node.name) : undefined;
    const referenceOperand = (path: NodePath) => gridValue(path) !== null || !!(stateBinding(path) && states.has(stateBinding(path)!));
    // Iteratively reject state variables used as objects, exposed externally, or assigned arbitrary values.
    let pruned = true;
    while (pruned) {
      pruned = false;
      for (const binding of states) {
        const valid = binding.constantViolations.every((path) => path.isAssignmentExpression({operator: "="}) &&
          path.get("left").isIdentifier({name: binding.identifier.name}) && gridValue(path.get("right")) !== null) &&
          binding.referencePaths.every((reference) => {
            const parent = reference.parentPath;
            if (parent?.isBinaryExpression() && ["===", "!=="].includes(parent.node.operator)) {
              return referenceOperand(parent.get(reference.key === "left" ? "right" : "left"));
            }
            if (parent?.isSwitchStatement() && parent.get("discriminant") === reference) {
              return parent.get("cases").every((entry) => !entry.node.test || gridValue(entry.get("test")) !== null);
            }
            return false;
          });
        if (!valid) { states.delete(binding); pruned = true; }
      }
    }
    const converted = new Set<t.Node>();
    let changes = 0;
    traverse(context.ast, {
      CallExpression: {
        exit(path) {
          if (hasDynamicScope(path) || path.node.arguments.length !== 1 ||
              !t.isNumericLiteral(path.node.arguments[0])) return;
          const table = lookup(path.get("callee"));
          const value = table?.strings?.[path.node.arguments[0].value];
          if (typeof value !== "string") return;
          path.replaceWith(t.stringLiteral(value));
          changes++;
        },
      },
      MemberExpression: {
        exit(path) {
          if (hasDynamicScope(path)) return;
          const value = gridValue(path);
          if (value === null) return;
          const parent = path.parentPath;
          let safe = false;
          if (parent.isVariableDeclarator() && parent.get("init") === path && t.isIdentifier(parent.node.id)) {
            const binding = parent.scope.getBinding(parent.node.id.name);
            safe = !!binding && states.has(binding);
          } else if (parent.isAssignmentExpression({operator: "="}) && parent.get("right") === path) {
            const binding = stateBinding(parent.get("left"));
            safe = !!binding && states.has(binding);
          } else if (parent.isBinaryExpression() && ["===", "!=="].includes(parent.node.operator)) {
            const other = parent.get(path.key === "left" ? "right" : "left");
            // Numeric operands can only have arisen from a sibling conversion in this pass.
            safe = referenceOperand(other) || (other.isNumericLiteral() && converted.has(other.node));
          } else if (parent.isSwitchCase() && parent.get("test") === path) {
            const dispatcher = parent.parentPath;
            if (dispatcher?.isSwitchStatement()) {
              const binding = stateBinding(dispatcher.get("discriminant"));
              safe = !!binding && states.has(binding);
            }
          }
          if (!safe) return;
          const replacement = t.numericLiteral(value);
          converted.add(replacement);
          path.replaceWith(replacement);
          changes++;
        },
      },
    });
    if (changes) context.report({code: "decode.runtime-tables", message: "折叠已验证的可信运行时表访问"});
    return changes;
  },
});
