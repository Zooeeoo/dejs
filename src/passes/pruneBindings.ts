import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import type { Pass } from "../types.js";
import { isPureExpression } from "../util.js";

const traverse = traversePkg.default || traversePkg;

export const pruneBindings: Pass = {
  name: "pruneBindings",
  run(ast) {
    let changed = false;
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
            changed = true;
            scopeChanged = true;
          }
        }
      }
    };

    traverse(ast, {
      Program: { exit(path) { clean(path.scope); } },
      Function: { exit(path) { clean(path.scope); } },
      BlockStatement: { exit(path) { if (path.scope !== path.parentPath?.scope) clean(path.scope); } },
    });
    return changed;
  },
};

void t;
