import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { initializedBefore, hasDynamicScope } from "../../analysis/bindings.js";
import { hoistedDeclarations, simpleStatements } from "../../analysis/controlFlow.js";

const traverse = traversePkg.default || traversePkg;

interface CaseEntry {
  statements: t.Statement[];
  target?: number;
  halt: boolean;
}

function readCase(statements: t.Statement[], state: string): CaseEntry | null {
  const body = statements.filter((statement) => !t.isEmptyStatement(statement));
  const terminal = body[body.length - 1];
  if (t.isReturnStatement(terminal) || t.isThrowStatement(terminal)) {
    return simpleStatements(body) ? { statements: body, halt: true } : null;
  }
  // A numeric assignment without break falls through; it is not a goto.
  if (!t.isBreakStatement(terminal) || terminal.label) return null;
  body.pop();
  const last = body[body.length - 1];
  if (!t.isExpressionStatement(last) || !t.isAssignmentExpression(last.expression, { operator: "=" }) ||
      !t.isIdentifier(last.expression.left, { name: state }) || !t.isNumericLiteral(last.expression.right) ||
      !simpleStatements(body)) return null;
  return { statements: body, target: last.expression.right.value, halt: false };
}

/** Follow an acyclic dispatcher, retaining state updates whenever the state is observable. */
export const unflattenIntegerSwitch = defineRule({
  id: "reconstruct.integer-switch",
  phase: "reconstruct",
  requiresFreshScope: true,
  apply(context) {
    let changes = 0;
    const rewrite = (path: NodePath<t.ForStatement | t.WhileStatement>) => {
      if (hasDynamicScope(path)) return;
      if (path.isForStatement() && (path.node.init || path.node.update)) return;
      const test = path.node.test;
      if (!t.isBinaryExpression(test, { operator: "!==" }) ||
          !t.isIdentifier(test.left) || !t.isNumericLiteral(test.right)) return;
      let body = path.node.body;
      if (t.isBlockStatement(body)) {
        if (body.body.length !== 1) return;
        body = body.body[0];
      }
      if (!t.isSwitchStatement(body) || !t.isIdentifier(body.discriminant, { name: test.left.name })) return;
      const binding = path.scope.getBinding(test.left.name);
      if (!binding || binding.kind === "const" || !initializedBefore(binding, path, false) ||
          binding.path.parentPath?.parentPath !== path.parentPath ||
          !binding.path.isVariableDeclarator() || !t.isNumericLiteral(binding.path.node.init)) return;
      if (binding.constantViolations.some((violation) =>
          violation.node !== binding.path.node && !violation.findParent((parent) => parent.node === path.node))) return;

      const cases = new Map<number, CaseEntry>();
      for (const entry of body.cases) {
        if (!entry.test || !t.isNumericLiteral(entry.test) || cases.has(entry.test.value)) return;
        const parsed = readCase(entry.consequent, test.left.name);
        if (!parsed) return;
        cases.set(entry.test.value, parsed);
      }
      const keepState = binding.referencePaths.some((reference) =>
        reference.node !== test.left && reference.node !== body.discriminant);
      const output: t.Statement[] = [];
      const visited = new Set<number>();
      let current = binding.path.node.init.value;
      while (current !== test.right.value) {
        if (visited.has(current)) return;
        visited.add(current);
        const entry = cases.get(current);
        if (!entry) return;
        const statements = !keepState && !entry.halt ? entry.statements.slice(0, -1) : entry.statements;
        output.push(...statements.map((statement) => t.cloneNode(statement, true)));
        if (entry.halt) break;
        current = entry.target!;
      }
      const hoisted = hoistedDeclarations(body.cases.flatMap((entry) => entry.consequent));
      if (hoisted) output.unshift(hoisted);
      path.replaceWith(t.blockStatement(output));
      if (!keepState && !binding.path.removed) binding.path.remove();
      changes++;
      context.report({ code: "reconstruct.integer-switch", message: "展开已验证的整数状态分发器" });
    };
    traverse(context.ast, {
      ForStatement: { exit(path) { rewrite(path); } },
      WhileStatement: { exit(path) { rewrite(path); } },
    });
    return changes;
  },
});
