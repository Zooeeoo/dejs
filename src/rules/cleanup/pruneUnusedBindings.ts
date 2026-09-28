import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import { defineRule } from "../../engine/index.js";
import { isPureBuiltinCall, isPureExpression } from "../../util.js";

const traverse = traversePkg.default || traversePkg;

/**
 * 未引用绑定清理规则。
 *
 * 只删除可以安全丢弃的声明：函数声明，以及初始值为空 / 纯表达式 /
 * 内建非变异调用的变量。函数声明改写了 AST 的规则若残留过期绑定，
 * 依赖引用集合的规则可能漏删，这里是最后一道兜底。
 */
export const pruneUnusedBindings = defineRule({
  id: "cleanup.unused-bindings",
  phase: "cleanup",
  apply(context) {
    let changes = 0;
    const removable = (declarator: t.VariableDeclarator) =>
      !declarator.init || isPureExpression(declarator.init) || isPureBuiltinCall(declarator.init);
    const clean = (scope: any) => {
      let scopeChanged = true;
      while (scopeChanged) {
        scopeChanged = false;
        scope.crawl();
        for (const binding of Object.values(scope.bindings) as any[]) {
          if (binding.referenced) continue;
          const path = binding.path as NodePath;
          if (path.removed) continue;
          if (path.isFunctionDeclaration() || (path.isVariableDeclarator() && removable(path.node))) {
            path.remove();
            changes++;
            scopeChanged = true;
          }
        }
      }
    };
    traverse(context.ast, {
      Program: { exit(path) { clean(path.scope); } },
      Function: { exit(path) { clean(path.scope); } },
      BlockStatement: { exit(path) { if (path.scope !== path.parentPath?.scope) clean(path.scope); } },
    });
    return changes;
  },
});
