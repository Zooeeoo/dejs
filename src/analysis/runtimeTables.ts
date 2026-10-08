import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import generatePkg from "@babel/generator";
import { execFileSync } from "node:child_process";
import type { Binding, NodePath } from "@babel/traverse";
import type { Fingerprint } from "../profile.js";

const traverse = traversePkg.default || traversePkg;
const generate = (generatePkg as typeof generatePkg & { default?: typeof generatePkg }).default ?? generatePkg;

export interface RuntimeTable {
  strings?: string[];
  references?: number[][];
}

export interface RuntimeTables {
  namespace: Binding;
  tables: Map<string, RuntimeTable>;
}

/** This is a resource limit for explicitly trusted code, not a security sandbox. */
const worker = String.raw`
const fs = require("node:fs");
const vm = require("node:vm");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const probe = function(namespace) {
  const output = Object.create(null);
  const ids = new Map();
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(namespace))) {
    const fn = descriptor.value;
    if (typeof fn !== "function") continue;
    try {
      const grid = fn();
      if (Array.isArray(grid) && grid.length && grid.length <= 20000 && grid.every(Array.isArray)) {
        const again = fn();
        if (!Array.isArray(again) || again.length !== grid.length) continue;
        let cells = 0;
        const references = [];
        let valid = true;
        const unique = new Set();
        for (let r = 0; r < grid.length; r++) {
          if (!Array.isArray(again[r]) || again[r].length !== grid[r].length) { valid = false; break; }
          const row = [];
          for (let c = 0; c < grid[r].length; c++) {
            const value = grid[r][c];
            if (++cells > 20000 || !value || typeof value !== "object" || value !== again[r][c]) { valid = false; break; }
            unique.add(value);
            if (!ids.has(value)) ids.set(value, ids.size);
            row.push(ids.get(value));
          }
          if (!valid) break;
          references.push(row);
        }
        if (valid && cells && unique.size < cells) {
          output[key] = {references};
          continue;
        }
      }
    } catch {}
    try {
      const strings = [];
      let ended = false;
      for (let i = 0; i < 20000; i++) {
        const value = fn(i);
        if (value === undefined) { ended = true; break; }
        if (typeof value !== "string") { strings.length = 0; break; }
        strings.push(value);
      }
      if (strings.length && ended && fn(0) === strings[0]) output[key] = {strings};
    } catch {}
  }
  return JSON.stringify(output);
};
const code = "(function(){" + input.shell + ";return (" + probe.toString() + ")(" + input.name + ");})()";
const sandbox = Object.create(null);
vm.createContext(sandbox, {codeGeneration: {strings: false, wasm: false}});
try {
  const output = vm.runInContext(code, sandbox, {timeout: input.timeout});
  process.stdout.write(output);
} catch { process.stdout.write("{}"); }
`;

export function discoverRuntimeTables(ast: t.File, fingerprint: Fingerprint): RuntimeTables | null {
  if (fingerprint.runtimeTableExecution !== "trusted") return null;
  const timeout = fingerprint.runtimeTableTimeoutMs ?? 5000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 5000) return null;
  const groups = new Map<Binding, { paths: NodePath<t.ExpressionStatement>[]; factories: number }>();
  traverse(ast, {
    ExpressionStatement(path) {
      const expression = path.node.expression;
      if (!t.isAssignmentExpression(expression, { operator: "=" }) ||
          !t.isMemberExpression(expression.left) || expression.left.computed ||
          !t.isIdentifier(expression.left.object) || !t.isIdentifier(expression.left.property)) return;
      const binding = path.scope.getBinding(expression.left.object.name);
      if (!binding?.constant || !binding.path.isFunctionDeclaration() ||
          binding.path.node.body.body.length || binding.path.node.body.directives.length ||
          path.parentPath !== binding.path.parentPath) return;
      const group = groups.get(binding) ?? { paths: [], factories: 0 };
      group.paths.push(path);
      if (t.isCallExpression(expression.right) && t.isFunctionExpression(expression.right.callee) &&
          !expression.right.callee.params.length && !expression.right.arguments.length) group.factories++;
      groups.set(binding, group);
    },
  });
  const selected = [...groups.entries()]
    .filter(([binding, group]) => group.factories &&
      (!fingerprint.runtimeTableNamespace || binding.identifier.name === fingerprint.runtimeTableNamespace))
    .sort((a, b) => b[1].factories - a[1].factories)[0];
  if (!selected) return null;
  const [namespace, group] = selected;
  const assignments = new Set(group.paths.map((path) => path.node.expression));
  const container = namespace.path.parentPath;
  const first = Number(group.paths[0].key);
  const last = Number(group.paths[group.paths.length - 1].key);
  if (!container?.isBlockStatement() && !container?.isProgram()) return null;
  const shellStatements = new Set(group.paths.map((path) => path.node));
  if (container.node.body.slice(first, last + 1).some((statement) =>
      !shellStatements.has(statement as t.ExpressionStatement) && statement !== namespace.path.node &&
      !t.isEmptyStatement(statement))) return null;
  // Reject replacement or extension of the namespace outside the extracted shell.
  if (namespace.referencePaths.some((reference) => {
    const member = reference.parentPath;
    if (!member?.isMemberExpression() || member.get("object") !== reference) return true;
    const parent = member.parentPath;
    if (parent?.isAssignmentExpression() && parent.get("left") === member) return !assignments.has(parent.node);
    return parent?.isUpdateExpression() || parent?.isUnaryExpression({ operator: "delete" });
  })) return null;
  const shell = [namespace.path.node, ...group.paths.map((path) => path.node)]
    .map((node) => generate(node, {compact: true}).code).join("\n");
  try {
    const result = execFileSync(process.execPath, ["-e", worker], {
      input: JSON.stringify({shell, name: namespace.identifier.name, timeout}),
      encoding: "utf8",
      timeout: timeout + 250,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const data = JSON.parse(result) as Record<string, RuntimeTable>;
    return {namespace, tables: new Map(Object.entries(data))};
  } catch { return null; }
}
