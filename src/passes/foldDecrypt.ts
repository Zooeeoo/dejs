import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import type { Pass } from "../types.js";
import { literalFromValue } from "../util.js";

const traverse = traversePkg.default || traversePkg;

function resolvesToTarget(path: NodePath, target: string, seen = new Set<t.Node>()): boolean {
  if (!t.isIdentifier(path.node)) return false;
  if (path.node.name === target) return true;

  const binding = path.scope.getBinding(path.node.name);
  if (!binding || seen.has(binding.path.node)) return false;
  seen.add(binding.path.node);

  const init = binding.path.isVariableDeclarator()
    ? binding.path.get("init")
    : null;
  return !!init && !Array.isArray(init) && !!init.node && resolvesToTarget(init as NodePath, target, seen);
}

export const foldDecrypt: Pass = {
  name: "foldDecrypt",
  run(ast, context) {
    const { decryptTargetName, decryptFn } = context.fingerprint;
    if (!decryptTargetName || !decryptFn) return false;

    let changed = false;
    traverse(ast, {
      CallExpression: {
        exit(path) {
          const callee = path.get("callee");
          if (Array.isArray(callee) || !callee.isIdentifier()) return;
          if (!resolvesToTarget(callee, decryptTargetName)) return;

          const args = path.node.arguments;
          if (!args.length || args.some((arg) => !t.isStringLiteral(arg) && !t.isNumericLiteral(arg))) return;

          try {
            const values = args.map((arg) => {
              if (t.isStringLiteral(arg) || t.isNumericLiteral(arg)) return arg.value;
              throw new Error("unsupported decrypt argument");
            });
            path.replaceWith(literalFromValue(decryptFn(...values)));
            changed = true;
          } catch {
            // A site-specific decryptor may reject some calls. Keep them intact.
          }
        },
      },
    });
    return changed;
  },
};
