import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { isPureExpression } from "../../util.js";

const traverse = traversePkg.default || traversePkg;

export const pruneUnusedBindings = defineRule({
  id: "cleanup.unused-bindings",
  phase: "cleanup",
  apply(context) {
    let changes = 0;
    const clean = (scope: any) => {
      let scopeChanged = true;
      while (scopeChanged) {
        scopeChanged = false;
        scope.crawl();
        for (const binding of Object.values(scope.bindings) as any[]) {
          if (binding.referenced) continue;
          const path = binding.path as NodePath;
          if (path.removed) continue;
          if (path.isFunctionDeclaration() || (path.isVariableDeclarator() && (!path.node.init || isPureExpression(path.node.init)))) {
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
