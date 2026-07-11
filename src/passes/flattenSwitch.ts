import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import type { Pass } from "../types.js";

const traverse = traversePkg.default || traversePkg;

interface FlowInfo {
  parts: string[];
  declaration: NodePath<t.VariableDeclarator>;
}

function staticTrue(node: t.Expression): boolean {
  if (t.isBooleanLiteral(node)) return node.value;
  return t.isUnaryExpression(node, { operator: "!" }) &&
    t.isUnaryExpression(node.argument, { operator: "!" }) &&
    (t.isArrayExpression(node.argument.argument) || t.isObjectExpression(node.argument.argument));
}

export const flattenSwitch: Pass = {
  name: "flattenSwitch",
  run(ast) {
    let changed = false;
    const arrays = new Map<t.Node, FlowInfo>();

    traverse(ast, {
      VariableDeclarator: {
        exit(path: NodePath<t.VariableDeclarator>) {
          const { id, init } = path.node;
          if (!t.isIdentifier(id) || !t.isCallExpression(init) || !t.isMemberExpression(init.callee)) return;
          if (!t.isStringLiteral(init.callee.object) || init.arguments.length !== 1 || !t.isStringLiteral(init.arguments[0])) return;
          const property = init.callee.property;
          const method = t.isIdentifier(property) ? property.name : t.isStringLiteral(property) ? property.value : null;
          if (method !== "split") return;
          const binding = path.scope.getBinding(id.name);
          if (binding) arrays.set(binding.path.node, { parts: init.callee.object.value.split(init.arguments[0].value), declaration: path });
        },
      },
    });

    const flatten = (path: NodePath, body: t.Node, leading: t.Statement[] = []): boolean => {
      if (!t.isBlockStatement(body) || !body.body.length) return false;
      const first = body.body[0];
      if (!t.isSwitchStatement(first) || body.body.length > 2 || (body.body.length === 2 && !t.isBreakStatement(body.body[1]))) return false;
      if (t.isWhileStatement(path.node) && !staticTrue(path.node.test)) return false;

      const discriminant = first.discriminant;
      if (!t.isMemberExpression(discriminant) || !discriminant.computed || !t.isIdentifier(discriminant.object)) return false;
      const arrayBinding = path.scope.getBinding(discriminant.object.name);
      const info = arrayBinding ? arrays.get(arrayBinding.path.node) : undefined;
      if (!info || !t.isUpdateExpression(discriminant.property, { operator: "++" }) || discriminant.property.prefix) return false;
      if (!t.isIdentifier(discriminant.property.argument)) return false;

      const indexBinding = path.scope.getBinding(discriminant.property.argument.name);
      if (!indexBinding?.path.isVariableDeclarator() || !t.isNumericLiteral(indexBinding.path.node.init, { value: 0 })) return false;

      const cases = new Map<string, t.SwitchCase>();
      let invalid = false;
      for (const item of first.cases) {
        if (!item.test || (!t.isStringLiteral(item.test) && !t.isNumericLiteral(item.test))) {
          invalid = true;
          continue;
        }
        const key = String(item.test.value);
        if (cases.has(key)) invalid = true;
        cases.set(key, item);
      }
      if (invalid || new Set(info.parts).size !== info.parts.length) return false;

      const flattened: t.Statement[] = [];
      for (const key of info.parts) {
        const item = cases.get(key);
        if (!item || !item.consequent.length) return false;
        const statements = item.consequent.slice();
        if (!t.isContinueStatement(statements.pop())) return false;
        if (statements.some((statement) => t.isBreakStatement(statement) || t.isContinueStatement(statement))) return false;
        flattened.push(...statements);
      }
      if (!flattened.length) return false;

      const onlyDispatcherUse = arrayBinding?.referencePaths.every((reference) => reference.findParent((parent) => parent.node === first)) ?? false;
      path.replaceWith(t.blockStatement([...leading, ...flattened]));
      if (onlyDispatcherUse && !info.declaration.removed) info.declaration.remove();
      return true;
    };

    traverse(ast, {
      WhileStatement: { exit(path) { if (flatten(path, path.node.body)) changed = true; } },
      ForStatement: {
        exit(path) {
          if (path.node.test !== null || path.node.update !== null) return;
          const leading: t.Statement[] = [];
          if (path.node.init) {
            if (t.isVariableDeclaration(path.node.init)) leading.push(path.node.init);
            else if (t.isExpression(path.node.init)) leading.push(t.expressionStatement(path.node.init));
            else return;
          }
          if (flatten(path, path.node.body, leading)) changed = true;
        },
      },
    });
    return changed;
  },
};
