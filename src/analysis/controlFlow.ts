import * as t from "@babel/types";

/** Preserve function-scoped var bindings when removing unreachable statements. */
export function hoistedDeclarations(nodes: readonly t.Node[]): t.VariableDeclaration | null {
  const names = new Set<string>();
  const visit = (node: t.Node): void => {
    if (t.isFunction(node)) return;
    if (t.isVariableDeclaration(node, { kind: "var" })) {
      for (const decl of node.declarations) {
        for (const name of Object.keys(t.getBindingIdentifiers(decl.id))) names.add(name);
      }
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = (node as unknown as Record<string, unknown>)[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === "object") visit(child as t.Node);
      }
    }
  };
  nodes.forEach(visit);
  return names.size ? t.variableDeclaration("var", [...names].map((name) =>
    t.variableDeclarator(t.identifier(name)))) : null;
}

/** These dispatchers only support statements without block bindings or nested jumps. */
export function simpleStatements(nodes: readonly t.Node[]): boolean {
  const visit = (node: t.Node): boolean => {
    if (t.isFunction(node) || t.isClass(node)) return false;
    if (t.isVariableDeclaration(node) && node.kind !== "var") return false;
    if (t.isBreakStatement(node) || t.isContinueStatement(node)) return false;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = (node as unknown as Record<string, unknown>)[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === "object" && !visit(child as t.Node)) return false;
      }
    }
    return true;
  };
  return nodes.every(visit);
}

export function containsFunctionDeclaration(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (child) => { if (t.isFunctionDeclaration(child)) found = true; });
  return found;
}
