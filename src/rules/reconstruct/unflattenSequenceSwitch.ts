import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";

const traverse = traversePkg.default || traversePkg;

interface SequenceInfo {
  parts: string[];
  declaration: NodePath<t.VariableDeclarator>;
}

function staticTrue(node: t.Expression): boolean {
  if (t.isBooleanLiteral(node)) return node.value;
  return t.isUnaryExpression(node, { operator: "!" }) &&
    t.isUnaryExpression(node.argument, { operator: "!" }) &&
    (t.isArrayExpression(node.argument.argument) || t.isObjectExpression(node.argument.argument));
}

/**
 * 控制流平坦化还原规则。
 *
 * 把 `while (!![]) { switch (seq[i++]) { case '0': ...; continue; } }`
 * 还原为顺序语句，并在调度表变量只服务于该分发器时回收其声明。
 *
 * “只服务于分发器”的判定依赖 binding.referencePaths，因此必须要求
 * 流水线刷新作用域快照：上游 clone 型改写（foldConditions）会在引用集合里
 * 留下指向已废弃节点的过期引用，使判定永远为假、声明无法回收。
 */
export const unflattenSequenceSwitch = defineRule({
  id: "reconstruct.sequence-switch",
  phase: "reconstruct",
  requiresFreshScope: true,
  apply(context) {
    const sequences = new Map<t.Node, SequenceInfo>();
    traverse(context.ast, {
      VariableDeclarator: {
        exit(path: NodePath<t.VariableDeclarator>) {
          const { id, init } = path.node;
          if (!t.isIdentifier(id) || !init) return;
          const initPath = path.get("init");
          if (Array.isArray(initPath) || !initPath.node) return;
          const result = context.analysis.values.resolve(initPath as NodePath);
          if (!result.confident || !Array.isArray(result.value)) return;
          if (result.value.some((part) => typeof part !== "string" && typeof part !== "number")) return;
          const binding = path.scope.getBinding(id.name);
          if (binding) sequences.set(binding.path.node, { parts: result.value.map(String), declaration: path });
        },
      },
    });

    const rewrite = (path: NodePath, body: t.Node, leading: t.Statement[] = []): boolean => {
      if (!t.isBlockStatement(body) || !body.body.length) return false;
      const first = body.body[0];
      if (!t.isSwitchStatement(first) || body.body.length > 2 || (body.body.length === 2 && !t.isBreakStatement(body.body[1]))) return false;
      if (t.isWhileStatement(path.node) && !staticTrue(path.node.test)) return false;
      const discriminant = first.discriminant;
      if (!t.isMemberExpression(discriminant) || !discriminant.computed || !t.isIdentifier(discriminant.object)) return false;
      const sequenceBinding = path.scope.getBinding(discriminant.object.name);
      const info = sequenceBinding ? sequences.get(sequenceBinding.path.node) : undefined;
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

      const statements: t.Statement[] = [];
      for (const [index, key] of info.parts.entries()) {
        const item = cases.get(key);
        if (!item || !item.consequent.length) return false;
        const consequent = item.consequent.slice();
        const terminal = consequent.pop();
        const isFinalCase = index === info.parts.length - 1;
        if (!t.isContinueStatement(terminal) && !(isFinalCase && t.isReturnStatement(terminal))) return false;
        if (consequent.some((statement) => t.isBreakStatement(statement) || t.isContinueStatement(statement))) return false;
        statements.push(...consequent);
      }
      if (!statements.length) return false;
      const onlyDispatcherUse = sequenceBinding?.referencePaths.every((reference) => reference.findParent((parent) => parent.node === first)) ?? false;
      path.replaceWith(t.blockStatement([...leading, ...statements]));
      if (onlyDispatcherUse && !info.declaration.removed) info.declaration.remove();
      return true;
    };

    let changes = 0;
    traverse(context.ast, {
      WhileStatement: {
        exit(path) {
          if (rewrite(path, path.node.body)) changes++;
        },
      },
      ForStatement: {
        exit(path) {
          if (path.node.test !== null || path.node.update !== null) return;
          const leading: t.Statement[] = [];
          if (path.node.init) {
            if (t.isVariableDeclaration(path.node.init)) leading.push(path.node.init);
            else if (t.isExpression(path.node.init)) leading.push(t.expressionStatement(path.node.init));
            else return;
          }
          if (rewrite(path, path.node.body, leading)) changes++;
        },
      },
    });
    return changes;
  },
});
