import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { initializedBefore, unmodifiedObject, hasDynamicScope } from "../../analysis/bindings.js";
import { canDiscard } from "../../analysis/effects.js";
import { hoistedDeclarations, simpleStatements } from "../../analysis/controlFlow.js";

const traverse = traversePkg.default || traversePkg;

function staticTrue(node: t.Expression): boolean {
  if (t.isBooleanLiteral(node)) return node.value;
  return t.isUnaryExpression(node, { operator: "!" }) &&
    t.isUnaryExpression(node.argument, { operator: "!" }) &&
    ((t.isArrayExpression(node.argument.argument) && !node.argument.argument.elements.length) ||
     (t.isObjectExpression(node.argument.argument) && !node.argument.argument.properties.length));
}

/** Reconstruct a stable sequence dispatcher while preserving index increments and var hoisting. */
export const unflattenSequenceSwitch = defineRule({
  id: "reconstruct.sequence-switch",
  phase: "reconstruct",
  requiresFreshScope: true,
  apply(context) {
    let changes = 0;
    const rewrite = (path: NodePath<t.WhileStatement | t.ForStatement>) => {
      if (hasDynamicScope(path)) return;
      if (path.isWhileStatement() && !staticTrue(path.node.test)) return;
      if (path.isForStatement() && (path.node.init || path.node.test || path.node.update)) return;
      const body = path.node.body;
      if (!t.isBlockStatement(body) || body.body.length !== 2 ||
          !t.isBreakStatement(body.body[1]) || body.body[1].label) return;
      const dispatcher = body.body[0];
      if (!t.isSwitchStatement(dispatcher)) return;
      const discriminant = dispatcher.discriminant;
      if (!t.isMemberExpression(discriminant) || !discriminant.computed ||
          !t.isIdentifier(discriminant.object) ||
          !t.isUpdateExpression(discriminant.property, { operator: "++", prefix: false }) ||
          !t.isIdentifier(discriminant.property.argument)) return;
      const sequence = path.scope.getBinding(discriminant.object.name);
      const index = path.scope.getBinding(discriminant.property.argument.name);
      if (!sequence || !initializedBefore(sequence, path) || !unmodifiedObject(sequence) ||
          !index || !initializedBefore(index, path, false) ||
          index.path.parentPath?.parentPath !== path.parentPath ||
          !index.path.isVariableDeclarator() || !t.isNumericLiteral(index.path.node.init, { value: 0 }) ||
          index.constantViolations.some((violation) => violation.node !== discriminant.property && violation.node !== index.path.node)) return;
      const declaration = sequence.path;
      if (!declaration.isVariableDeclarator()) return;
      const init = declaration.get("init");
      if (!init.node || !canDiscard(init)) return;
      const resolved = context.analysis.values.resolve(init as NodePath);
      if (!resolved.confident || !Array.isArray(resolved.value) ||
          resolved.value.some((value) => typeof value !== "string" && typeof value !== "number")) return;

      const cases = new Map<string | number, t.SwitchCase>();
      for (const entry of dispatcher.cases) {
        if (!entry.test || (!t.isStringLiteral(entry.test) && !t.isNumericLiteral(entry.test)) ||
            cases.has(entry.test.value)) return;
        const statements = entry.consequent.slice();
        const last = statements[statements.length - 1];
        if (t.isContinueStatement(last) || t.isBreakStatement(last)) {
          if (last.label) return;
          statements.pop();
        }
        if (!simpleStatements(statements)) return;
        cases.set(entry.test.value, entry);
      }

      const statements: t.Statement[] = [];
      let returned = false;
      for (const [position, key] of resolved.value.entries()) {
        const entry = cases.get(key as string | number);
        if (!entry?.consequent.length) return;
        const consequent = entry.consequent.slice();
        const terminal = consequent.pop();
        const final = position === resolved.value.length - 1;
        if (t.isContinueStatement(terminal) && !terminal.label) {
          returned = false;
        } else if (final && t.isReturnStatement(terminal)) {
          consequent.push(terminal);
          returned = true;
        } else return;
        if (!simpleStatements(consequent)) return;
        statements.push(t.expressionStatement(t.cloneNode(discriminant.property, true)),
          ...consequent.map((statement) => t.cloneNode(statement, true)));
      }
      // The unsuccessful final dispatch also evaluates seq[index++].
      if (!returned) statements.push(t.expressionStatement(t.cloneNode(discriminant.property, true)));
      const hoisted = hoistedDeclarations(dispatcher.cases.flatMap((entry) => entry.consequent));
      if (hoisted) statements.unshift(hoisted);
      const onlyDispatcher = sequence.referencePaths.every((reference) => reference.node === discriminant.object);
      path.replaceWith(t.blockStatement(statements));
      if (onlyDispatcher && !declaration.removed) declaration.remove();
      changes++;
    };
    traverse(context.ast, {
      WhileStatement: { exit(path) { rewrite(path); } },
      ForStatement: { exit(path) { rewrite(path); } },
    });
    return changes;
  },
});
