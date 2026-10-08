import traversePkg from "@babel/traverse";
import type { Scope } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { canDiscard } from "../../analysis/effects.js";
import { hasDynamicScope } from "../../analysis/bindings.js";

const traverse = traversePkg.default || traversePkg;

/** Keep write-only bindings and destructuring declarations unless fully analyzed. */
export const pruneUnusedBindings = defineRule({
  id: "cleanup.unused-bindings",
  phase: "cleanup",
  requiresFreshScope: true,
  apply(context) {
    let changes = 0;
    const clean = (scope: Scope) => {
      if (hasDynamicScope(scope.path)) return;
      let scopeChanged = true;
      while (scopeChanged) {
        scopeChanged = false;
        scope.crawl();
        for (const binding of Object.values(scope.bindings)) {
          if (binding.referenced || binding.constantViolations.length) continue;
          const path = binding.path;
          if (path.removed) continue;
          if (path.isFunctionDeclaration()) {
            path.remove();
          } else if (path.isVariableDeclarator() && path.get("id").isIdentifier()) {
            const init = path.get("init");
            if (init.node && !canDiscard(init)) continue;
            path.remove();
          } else continue;
          changes++;
          scopeChanged = true;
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
