import * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { evaluateLiteral } from "../../util.js";

/** 条件折叠的分析结果：test 求值后保留的分支（为 null 表示删除整个语句）。 */
interface ConditionReplacement {
  replacement: t.Expression | t.Statement | null;
}

/**
 * 条件折叠规则。
 *
 * 匹配 IfStatement 和 ConditionalExpression，在 analyze 阶段对 test
 * 做静态求值；求值成功后 rewrite 保留对应分支、删除另一分支。
 * 用于消除混淆代码中 `if (true) {...} else {...}`、
 * `cond ? a : b` 这类基于常量 test 的死分支。
 *
 * - IfStatement：true 保留 consequent，false 保留 alternate（缺失则删除整条语句）。
 * - ConditionalExpression：true 保留 consequent，false 保留 alternate。
 *
 * 保留分支用 cloneNode 深拷贝后替换原节点，避免 Babel 共享节点
 * 导致后续 visitor 重复处理同一节点产生意外。
 */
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
