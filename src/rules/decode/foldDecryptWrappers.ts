import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { evaluateLiteral, literalFromValue } from "../../util.js";
import { canDiscard } from "../../analysis/effects.js";
import { resolvesToTarget, initializedBefore, hasDynamicScope } from "../../analysis/bindings.js";

const traverse = traversePkg.default || traversePkg;

type DecryptArgument = string | number;

interface WrapperInfo {
  params: string[];
  call: NodePath<t.CallExpression>;
}

function readReturnCall(path: NodePath): WrapperInfo | null {
  let params: t.Function["params"];
  let body: NodePath<t.BlockStatement> | null = null;

  if (path.isFunctionDeclaration() || path.isFunctionExpression() || path.isArrowFunctionExpression()) {
    if (path.node.async || (t.isFunctionDeclaration(path.node) || t.isFunctionExpression(path.node)) && path.node.generator) return null;
    params = path.node.params;
    if (path.isArrowFunctionExpression() && !t.isBlockStatement(path.node.body)) return null;
    const bodyPath = path.get("body");
    if (Array.isArray(bodyPath) || !bodyPath.isBlockStatement()) return null;
    body = bodyPath as NodePath<t.BlockStatement>;
  } else if (path.isVariableDeclarator()) {
    const init = path.get("init");
    if (Array.isArray(init) || !init.node || (!init.isFunctionExpression() && !init.isArrowFunctionExpression())) return null;
    if (init.isArrowFunctionExpression() && !t.isBlockStatement(init.node.body)) return null;
    if (init.node.async || (t.isFunctionExpression(init.node) && init.node.generator)) return null;
    params = init.node.params;
    const bodyPath = init.get("body");
    if (Array.isArray(bodyPath) || !bodyPath.isBlockStatement()) return null;
    body = bodyPath as NodePath<t.BlockStatement>;
  } else {
    return null;
  }

  if (!body || body.node.body.length !== 1 || params.some((param) => !t.isIdentifier(param))) return null;
  const statement = body.get("body.0");
  if (Array.isArray(statement) || !statement.isReturnStatement()) return null;
  const argument = statement.get("argument");
  if (Array.isArray(argument) || !argument.isCallExpression()) return null;
  return {
    params: params.map((param) => (param as t.Identifier).name),
    call: argument as NodePath<t.CallExpression>,
  };
}

function resolveFunctionBinding(path: NodePath, seen = new Set<t.Node>()): NodePath | null {
  if (!path.isIdentifier()) return null;
  const binding = path.scope.getBinding(path.node.name);
  if (!binding || seen.has(binding.path.node) || hasDynamicScope(path)) return null;
  seen.add(binding.path.node);
  if (binding.path.isFunctionDeclaration()) return binding.constant ? binding.path : null;
  if (!initializedBefore(binding, path)) return null;
  const init = binding.path.get("init");
  if (Array.isArray(init) || !init.node) return null;
  if (init.isFunctionExpression() || init.isArrowFunctionExpression()) return binding.path;
  return resolveFunctionBinding(init as NodePath, seen);
}


function staticArguments(paths: Array<NodePath>, resolve: (path: NodePath) => unknown): DecryptArgument[] | null {
  const values: DecryptArgument[] = [];
  for (const path of paths) {
    if (path.isSpreadElement() || !canDiscard(path)) return null;
    const result = resolve(path) as { confident?: boolean; value?: unknown };
    if (!result.confident || (typeof result.value !== "string" && typeof result.value !== "number")) return null;
    values.push(result.value);
  }
  return values;
}

function evaluateWrapperArgument(node: t.Expression, values: Map<string, DecryptArgument>): DecryptArgument | null {
  const materialize = (current: t.Expression): t.Expression | null => {
    if (t.isIdentifier(current)) {
      const value = values.get(current.name);
      return value === undefined ? null : literalFromValue(value);
    }
    if (t.isStringLiteral(current) || t.isNumericLiteral(current)) return t.cloneNode(current, true);
    if (t.isUnaryExpression(current)) {
      if (!t.isExpression(current.argument)) return null;
      const argument = materialize(current.argument);
      return argument ? t.unaryExpression(current.operator, argument, current.prefix) : null;
    }
    if (t.isBinaryExpression(current)) {
      if (!t.isExpression(current.left) || !t.isExpression(current.right)) return null;
      const left = materialize(current.left);
      const right = materialize(current.right);
      return left && right ? t.binaryExpression(current.operator, left, right) : null;
    }
    return null;
  };

  const expression = materialize(node);
  if (!expression) return null;
  const result = evaluateLiteral(expression);
  return result.confident && (typeof result.value === "string" || typeof result.value === "number")
    ? result.value
    : null;
}

export const foldDecryptWrappers = defineRule({
  id: "decode.decrypt-wrappers",
  phase: "decode",
  requiresFreshScope: true,
  apply(context) {
    const { decryptTargetName, decryptFn } = context.fingerprint;
    if (!decryptTargetName || !decryptFn) return 0;
    const configuredDepth = context.fingerprint.decryptWrapperMaxDepth;
    const maxDepth = Number.isSafeInteger(configuredDepth) && configuredDepth! >= 0 ? configuredDepth! : 20;
    let changes = 0;

    const resolveInvocation = (
      callee: NodePath,
      arguments_: DecryptArgument[],
      depth: number,
      seen: Set<t.Node>,
    ): DecryptArgument[] | null => {
      if (resolvesToTarget(callee, decryptTargetName)) return arguments_;
      if (depth >= maxDepth) return null;

      const bindingPath = resolveFunctionBinding(callee);
      if (!bindingPath || seen.has(bindingPath.node)) return null;
      seen.add(bindingPath.node);
      const wrapper = readReturnCall(bindingPath);
      if (!wrapper || wrapper.params.length !== arguments_.length) return null;

      const values = new Map(wrapper.params.map((param, index) => [param, arguments_[index]]));
      const nextArguments: DecryptArgument[] = [];
      for (const argument of wrapper.call.node.arguments) {
        if (!t.isExpression(argument) || t.isSpreadElement(argument)) return null;
        const value = evaluateWrapperArgument(argument, values);
        if (value === null) return null;
        nextArguments.push(value);
      }

      const nextCallee = wrapper.call.get("callee");
      if (Array.isArray(nextCallee)) return null;
      return resolveInvocation(nextCallee as NodePath, nextArguments, depth + 1, seen);
    };

    traverse(context.ast, {
      CallExpression: {
        exit(path: NodePath<t.CallExpression>) {
          if (!path.get("callee").isIdentifier()) return;
          if (path.scope.getBinding(decryptTargetName) !== path.scope.getProgramParent().getBinding(decryptTargetName)) return;
          const arguments_ = staticArguments(path.get("arguments") as Array<NodePath>, (argument) => context.analysis.values.resolve(argument));
          if (!arguments_) return;
          const callee = path.get("callee");
          if (Array.isArray(callee) || resolvesToTarget(callee as NodePath, decryptTargetName)) return;
          const resolved = resolveInvocation(callee as NodePath, arguments_, 0, new Set());
          if (!resolved) return;
          path.replaceWith(t.callExpression(t.identifier(decryptTargetName), resolved.map(literalFromValue)));
          changes++;
        },
      },
    });
    return changes;
  },
});
