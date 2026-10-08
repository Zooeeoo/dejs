import * as t from "@babel/types";
import type { NodePath } from "@babel/traverse";
import { evaluateLiteral, isPureExpression, isPureBuiltinCall, getMemberName } from "../util.js";
import { initializedBefore, hasDynamicScope, unmodifiedObject } from "./bindings.js";

/** Repeating a read must neither allocate a new identity nor evaluate user code. */
export function canRepeat(path: NodePath): boolean {
  const literal = evaluateLiteral(path.node);
  if (literal.confident) return true;
  if (!path.isIdentifier() || hasDynamicScope(path)) return false;
  const binding = path.scope.getBinding(path.node.name);
  if (!binding?.constant) return false;
  if (binding.kind === "param" || binding.path.isFunctionDeclaration()) return true;
  return initializedBefore(binding, path);
}

/** Resolve a data member without executing getters, calls, or following escaped objects. */
function dataValue(path: NodePath, seen = new Set<t.Node>()): t.Node | null {
  if (seen.has(path.node)) return null;
  seen.add(path.node);
  if (path.isIdentifier()) {
    const binding = path.scope.getBinding(path.node.name);
    if (!binding || !initializedBefore(binding, path) || !unmodifiedObject(binding)) return null;
    const init = binding.path.get("init");
    return !Array.isArray(init) && init.node ? dataValue(init as NodePath, seen) : null;
  }
  if (!path.isMemberExpression()) return path.node;
  const value = dataValue(path.get("object"), seen);
  const key = getMemberName(path.node);
  if (key === null || !value) return null;
  if (t.isObjectExpression(value)) {
    if (value.properties.some((property) => !t.isObjectProperty(property) || property.computed)) return null;
    if (key === "__proto__") return null;
    const properties = (value.properties as t.ObjectProperty[]).filter((property) =>
      (t.isIdentifier(property.key) ? property.key.name :
        t.isStringLiteral(property.key) || t.isNumericLiteral(property.key) ? String(property.key.value) : null) === key);
    return properties.length === 1 ? properties[0].value : null;
  }
  if (t.isArrayExpression(value) && !value.elements.some(t.isSpreadElement)) {
    if (key === "length") return t.numericLiteral(value.elements.length);
    if (/^(0|[1-9][0-9]*)$/.test(key)) return value.elements[Number(key)] ?? null;
  }
  return null;
}

export function canDiscard(path: NodePath<t.Node | null | undefined>): boolean {
  if (!path.node) return true;
  if (isPureExpression(path.node)) return true;
  if (path.isIdentifier()) return canRepeat(path);
  if (path.isMemberExpression()) {
    const value = dataValue(path);
    return !!value && isPureExpression(value);
  }
  if (path.isUnaryExpression({ operator: "typeof" }) && path.get("argument").isIdentifier()) {
    return canRepeat(path.get("argument"));
  }
  // Builtin calls are only discarded on literal strings with literal arguments.
  if (!isPureBuiltinCall(path.node)) return false;
  return !hasBuiltinMutation(path as NodePath);
}

export function hasBuiltinMutation(path: NodePath): boolean {
  let modified = false;
  path.scope.getProgramParent().path.traverse({
    MemberExpression(p) {
      if ((t.isIdentifier(p.node.property, { name: "prototype" }) ||
          t.isStringLiteral(p.node.property, { value: "__proto__" }))) {
        modified = true; p.stop();
      }
    },
    CallExpression(p) {
      if (t.isMemberExpression(p.node.callee) &&
          t.isIdentifier(p.node.callee.object, { name: "Object" }) &&
          t.isIdentifier(p.node.callee.property) &&
          ["defineProperty", "defineProperties", "setPrototypeOf"].includes(p.node.callee.property.name)) {
        modified = true; p.stop();
      }
    },
  });
  return modified;
}
