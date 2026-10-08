import * as t from "@babel/types";
import type { Binding, NodePath } from "@babel/traverse";
import { evaluateLiteral, getMemberName } from "../util.js";

/** A declaration executed again by an enclosing loop is not an intervening write. */
export function stableBinding(binding: Binding): boolean {
  return binding.constant || binding.constantViolations.every((path) => path.node === binding.path.node);
}

/** Only straightforward, dominating initializations are treated as known values. */
export function initializedBefore(binding: Binding, reference: NodePath, requireConstant = true): boolean {
  if ((requireConstant && !stableBinding(binding)) || !binding.path.isVariableDeclarator()) return false;
  if (binding.path.getFunctionParent() !== reference.getFunctionParent()) return false;
  const declaration = binding.path.parentPath;
  if (!declaration?.isVariableDeclaration()) return false;
  const container = declaration.parentPath;
  if (!container?.isProgram() && !container?.isBlockStatement()) return false;
  let current: NodePath | null = reference;
  while (current && current.parentPath !== container) current = current.parentPath;
  if (!current) return false;
  if (current === declaration) {
    let declarator: NodePath | null = reference;
    while (declarator && declarator.parentPath !== declaration) declarator = declarator.parentPath;
    return !!declarator && typeof declarator.key === "number" &&
      typeof binding.path.key === "number" && declarator.key > binding.path.key;
  }
  return typeof declaration.key === "number" && typeof current.key === "number" &&
    declaration.key < current.key;
}

export function isWriteTarget(path: NodePath): boolean {
  let current = path;
  for (;;) {
    const parent = current.parentPath;
    if (!parent) return false;
    if ((parent.isAssignmentExpression() && current.key === "left") ||
        (parent.isUpdateExpression() && current.key === "argument") ||
        (parent.isUnaryExpression({operator: "delete"}) && current.key === "argument") ||
        ((parent.isForInStatement() || parent.isForOfStatement()) && current.key === "left")) return true;
    if ((parent.isObjectProperty() && current.key === "value" && parent.parentPath?.isObjectPattern()) ||
        parent.isObjectPattern() || parent.isArrayPattern() || parent.isRestElement() ||
        (parent.isAssignmentPattern() && current.key === "left")) current = parent;
    else return false;
  }
}

export function hasDynamicScope(path: NodePath): boolean {
  const root = path.getFunctionParent() ?? path.scope.getProgramParent().path;
  let dynamic = false;
  root.traverse({
    Identifier(p) {
      if (p.isReferencedIdentifier() && ["eval", "Function"].includes(p.node.name)) {
        dynamic = true; p.stop();
      }
    },
    MemberExpression(p) {
      if (["eval", "constructor"].includes(getMemberName(p.node) ?? "")) {
        dynamic = true; p.stop();
      }
    },
    WithStatement(p) { dynamic = true; p.stop(); },
    CallExpression(p) {
      if (t.isIdentifier(p.node.callee, { name: "eval" })) { dynamic = true; p.stop(); }
    },
  });
  return dynamic;
}

/** Reject writes, object escapes and method calls not explicitly proven safe. */
export function unmodifiedObject(
  binding: Binding,
  allowCall: (member: NodePath<t.MemberExpression>) => boolean = () => false,
  seen = new Set<Binding>(),
): boolean {
  if (!stableBinding(binding) || hasDynamicScope(binding.path) || seen.has(binding)) return false;
  const next = new Set(seen).add(binding);
  return binding.referencePaths.every((reference) => {
    let member = reference.parentPath;
    if (member?.isVariableDeclarator() && member.get("init") === reference && t.isIdentifier(member.node.id)) {
      const alias = member.scope.getBinding(member.node.id.name);
      return !!alias && initializedBefore(binding, reference) && unmodifiedObject(alias, allowCall, next);
    }
    if (!member?.isMemberExpression() || member.get("object") !== reference) return false;
    const chain: t.MemberExpression[] = [member.node];
    while (member.parentPath?.isMemberExpression() && member.parentPath.get("object") === member) {
      member = member.parentPath;
      chain.push(member.node as t.MemberExpression);
    }
    if (isWriteTarget(member)) return false;
    if (member.parentPath?.isCallExpression() && member.parentPath.get("callee") === member) {
      return allowCall(member as NodePath<t.MemberExpression>);
    }
    // Primitive members cannot expose a mutable object through a return, argument, or alias.
    let value: t.Node | null | undefined = binding.path.isVariableDeclarator() ? binding.path.node.init : null;
    for (const access of chain) {
      const key = getMemberName(access);
      if (key === null) { value = null; break; }
      if (t.isObjectExpression(value)) {
        if (value.properties.some((property) => !t.isObjectProperty(property) || property.computed)) { value = null; break; }
        const properties = value.properties as t.ObjectProperty[];
        const matching = properties.filter((property) =>
          (t.isIdentifier(property.key) ? property.key.name :
            t.isStringLiteral(property.key) || t.isNumericLiteral(property.key) ? String(property.key.value) : null) === key);
        value = matching.length === 1 ? matching[0].value : null;
      } else if (t.isArrayExpression(value) && /^(0|[1-9][0-9]*)$/.test(key)) value = value.elements[Number(key)];
      else { value = null; break; }
    }
    if (value && evaluateLiteral(value).confident) return true;
    const parent = member.parentPath;
    return !!parent && (parent.isExpressionStatement() || parent.isBinaryExpression() ||
      parent.isUnaryExpression() || parent.isSwitchStatement() ||
      (parent.isIfStatement() && member.key === "test") ||
      (parent.isConditionalExpression() && member.key === "test"));
  });
}

/** A decrypt target denotes a stable top-level binding or an unbound global. */
export function resolvesToTarget(path: NodePath, target: string, seen = new Set<t.Node>()): boolean {
  if (!path.isIdentifier() || hasDynamicScope(path)) return false;
  const binding = path.scope.getBinding(path.node.name);
  const targetBinding = path.scope.getProgramParent().getBinding(target);
  if (path.node.name === target) {
    return binding === targetBinding && (!binding || binding.constant) &&
      (!binding || binding.path.isFunctionDeclaration() || initializedBefore(binding, path));
  }
  if (!binding || !initializedBefore(binding, path) || seen.has(binding.path.node)) return false;
  seen.add(binding.path.node);
  const init = binding.path.get("init");
  return !Array.isArray(init) && !!init.node && resolvesToTarget(init as NodePath, target, seen);
}
