import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";

const traverse = traversePkg.default || traversePkg;

/**
 * 对象属性合并规则。
 *
 * 把 `obj.k = v` 形式的分散赋值收敛回对象字面量，并删除对应赋值语句。
 * 遍历的是 binding.referencePaths，过期引用会让它对着已废弃节点做改写，
 * 因此要求流水线先刷新作用域快照。
 */
export const mergeObjectProperties = defineRule({
  id: "decode.object-properties",
  phase: "decode",
  requiresFreshScope: true,
  apply(context) {
    let changes = 0;
    traverse(context.ast, {
      VariableDeclarator: {
        exit(path: NodePath<t.VariableDeclarator>) {
          const { id, init } = path.node;
          if (!t.isIdentifier(id) || !t.isObjectExpression(init)) return;
          const binding = path.scope.getBinding(id.name);
          if (!binding) return;

          const assignments: Array<{ key: string; path: NodePath; value: t.Node }> = [];
          const seen = new Set<t.Node>();
          for (const reference of binding.referencePaths) {
            const member = reference.parentPath;
            if (!member?.isMemberExpression() || member.get("object") !== reference) continue;
            const assignment = member.parentPath;
            if (!assignment?.isAssignmentExpression({ operator: "=" }) || assignment.get("left") !== member) continue;
            const key = member.node.computed && t.isStringLiteral(member.node.property)
              ? member.node.property.value
              : !member.node.computed && t.isIdentifier(member.node.property)
                ? member.node.property.name
                : null;
            if (key === null || seen.has(assignment.node)) continue;
            seen.add(assignment.node);
            const right = assignment.get("right");
            if (!right || Array.isArray(right) || !right.node) continue;
            assignments.push({ key, path: assignment, value: t.cloneNode(right.node, true) });
          }
          if (!assignments.length) return;

          init.properties.push(...assignments.map(({ key, value }) => t.objectProperty(t.stringLiteral(key), value as t.Expression)));
          const assignmentNodes = new Set(assignments.map((item) => item.path.node));
          const processed = new Set<t.Node>();
          for (const item of assignments) {
            if (item.path.removed) continue;
            const statement = item.path.findParent((parent) => parent.isExpressionStatement()) as NodePath<t.ExpressionStatement> | null;
            if (statement && !processed.has(statement.node)) {
              processed.add(statement.node);
              const expression = statement.node.expression;
              if (t.isSequenceExpression(expression) && expression.expressions.every((entry) =>
                t.isAssignmentExpression(entry, { operator: "=" }) &&
                t.isMemberExpression(entry.left) &&
                t.isIdentifier(entry.left.object, { name: id.name }),
              )) {
                statement.remove();
                changes++;
                continue;
              }
              if (t.isAssignmentExpression(expression, { operator: "=" }) && assignmentNodes.has(expression)) {
                statement.remove();
                changes++;
                continue;
              }
            }
            const parent = item.path.parentPath;
            if (parent?.isSequenceExpression()) {
              item.path.remove();
              changes++;
            } else if (parent?.isExpressionStatement() && parent.node.expression === item.path.node) {
              parent.remove();
              changes++;
            }
          }
          path.scope.crawl();
        },
      },
    });
    return changes;
  },
});
