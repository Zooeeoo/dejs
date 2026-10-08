import * as t from "@babel/types";
import type { Binding, NodePath } from "@babel/traverse";
import { getMemberName } from "../util.js";
import { initializedBefore, isWriteTarget } from "./bindings.js";
import { hasBuiltinMutation } from "./effects.js";
import type { RuntimeTables } from "./runtimeTables.js";

type Value = { kind: "table"; property: string } | { kind: "array"; items: Value[] } | { kind: "unknown" };
const unknown: Value = {kind: "unknown"};

/** Resolve values at their use position; names and a final global environment are insufficient. */
export function createRuntimeTableResolver(discovered: RuntimeTables) {
  const builtinMutation = hasBuiltinMutation(discovered.namespace.path);
  const resolve = (path: NodePath<t.Node | null | undefined>, seen = new Set<Binding>()): Value => {
    if (path.isIdentifier()) {
      const binding = path.scope.getBinding(path.node.name);
      if (!binding || seen.has(binding) || !initializedBefore(binding, path)) return unknown;
      const init = binding.path.get("init");
      if (Array.isArray(init) || !init.node) return unknown;
      const next = new Set(seen).add(binding);
      const value = resolve(init, next);
      if (value.kind !== "array") return value;
      const declaration = binding.path.parentPath;
      const container = declaration?.parentPath;
      if (!container?.isBlockStatement() && !container?.isProgram()) return unknown;
      let use: NodePath | null = path;
      while (use && use.parentPath !== container) use = use.parentPath;
      if (!use || typeof use.key !== "number") return unknown;
      const mutations: NodePath<t.ExpressionStatement>[] = [];
      for (const reference of binding.referencePaths) {
        const member = reference.parentPath;
        if (!member?.isMemberExpression() || member.get("object") !== reference || isWriteTarget(member)) return unknown;
        const call = member.parentPath;
        if (call?.isCallExpression() && call.get("callee") === member) {
          const operation = getMemberName(member.node);
          const statement = call.parentPath;
          if (!operation || !["shift", "pop", "reverse"].includes(operation) ||
              call.node.arguments.length || !statement?.isExpressionStatement() ||
              statement.parentPath !== container) return unknown;
          if (typeof statement.key === "number" && statement.key < use.key) mutations.push(statement);
        } else if (!member.node.computed || !t.isNumericLiteral(member.node.property)) return unknown;
      }
      const items = [...value.items];
      mutations.sort((a,b) => Number(a.key) - Number(b.key));
      for (const statement of mutations) {
        const call = statement.node.expression as t.CallExpression;
        const name = getMemberName(call.callee as t.MemberExpression);
        if (name === "shift") items.shift();
        else if (name === "pop") items.pop();
        else items.reverse();
      }
      return {kind: "array", items};
    }
    if (path.isArrayExpression()) {
      if (builtinMutation) return unknown;
      return {kind: "array", items: path.get("elements").map((element) =>
        element.node && !element.isSpreadElement() ? resolve(element, seen) : unknown)};
    }
    if (path.isMemberExpression()) {
      const object = path.get("object");
      const name = getMemberName(path.node);
      if (object.isIdentifier() && object.scope.getBinding(object.node.name) === discovered.namespace &&
          name !== null && discovered.tables.has(name)) return {kind: "table", property: name};
      const value = resolve(object, seen);
      if (value.kind === "array" && path.node.computed && t.isNumericLiteral(path.node.property)) {
        return value.items[path.node.property.value] ?? unknown;
      }
    }
    if (path.isCallExpression()) {
      if (builtinMutation) return unknown;
      const callee = path.get("callee");
      if (!callee.isMemberExpression() || getMemberName(callee.node) !== "concat" ||
          path.node.arguments.length !== 1) return unknown;
      const base = resolve(callee.get("object"), seen);
      const argument = path.get("arguments.0");
      if (base.kind !== "array" || argument.isSpreadElement()) return unknown;
      const value = resolve(argument, seen);
      return {kind: "array", items: [...base.items, ...(value.kind === "array" ? value.items : [value])]};
    }
    return unknown;
  };
  return (callee: NodePath) => {
    const value = resolve(callee);
    return value.kind === "table" ? discovered.tables.get(value.property) ?? null : null;
  };
}
