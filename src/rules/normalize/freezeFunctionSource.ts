import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { initializedBefore, hasDynamicScope, isWriteTarget } from "../../analysis/bindings.js";
import { getMemberName } from "../../util.js";

const traverse = traversePkg.default || traversePkg;

/** Optional source-preservation rule; only stable functions without escapes are frozen. */
export const freezeFunctionSource = defineRule({
  id: "normalize.function-source",
  phase: "normalize",
  requiresFreshScope: true,
  apply(context) {
    if (!context.source) return 0;
    let prototypeAccess = false;
    traverse(context.ast, {
      Identifier(path) {
        if (path.isReferencedIdentifier() && ["Function", "Reflect"].includes(path.node.name)) {
          prototypeAccess = true; path.stop();
        }
      },
    });
    if (prototypeAccess) return 0;
    let changes = 0;
    traverse(context.ast, {
      CallExpression: {
        exit(path) {
          const callee = path.get("callee");
          if (!callee.isMemberExpression() || getMemberName(callee.node) !== "toString" ||
              path.node.arguments.length || !t.isIdentifier(callee.node.object) || hasDynamicScope(path)) return;
          const binding = path.scope.getBinding(callee.node.object.name);
          if (!binding?.constant) return;
          let definition: t.Node | null = null;
          if (binding.path.isFunctionDeclaration()) definition = binding.path.node;
          else if (binding.path.isVariableDeclarator() && initializedBefore(binding, path)) {
            const init = binding.path.node.init;
            if (t.isFunctionExpression(init) || t.isArrowFunctionExpression(init)) definition = init;
          }
          if (!definition || definition.start == null || definition.end == null) return;
          if (!binding.referencePaths.every((reference) => {
            const parent = reference.parentPath;
            if (parent?.isCallExpression() && parent.get("callee") === reference) return true;
            return parent?.isMemberExpression() && parent.get("object") === reference &&
              getMemberName(parent.node) === "toString" && !isWriteTarget(parent) &&
              parent.parentPath?.isCallExpression() && parent.parentPath.get("callee") === parent;
          })) return;
          const raw = context.source!.slice(definition.start, definition.end);
          if (!raw) return;
          path.replaceWith(t.stringLiteral(raw));
          changes++;
          context.report({ code: "normalize.function-source", message: "保留已验证函数的原始源码" });
        },
      },
    });
    return changes;
  },
});
