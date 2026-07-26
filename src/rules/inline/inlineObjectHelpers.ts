import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";
import { getMemberName, isPureExpression } from "../../util.js";

const traverse = traversePkg.default || traversePkg;

interface InlineFunction {
  kind: "function";
  params: string[];
  result: t.Expression;
}

interface LiteralProperty {
  kind: "literal";
  value: t.StringLiteral | t.NumericLiteral | t.BooleanLiteral | t.NullLiteral;
}

type HelperProperty = InlineFunction | LiteralProperty;
type HelperMap = Map<string, HelperProperty>;

function isWriteTarget(path: NodePath<t.MemberExpression>): boolean {
  const parent = path.parentPath;
  return (parent.isAssignmentExpression() && path.parentKey === "left") ||
    (parent.isUpdateExpression() && path.parentKey === "argument") ||
    ((parent.isForInStatement() || parent.isForOfStatement()) && path.parentKey === "left");
}

function safeReturn(expression: t.Expression, params: string[]): boolean {
  const names = new Set(params);
  const used = new Set<string>();
  const visit = (node: t.Node): boolean => {
    if (t.isIdentifier(node)) {
      if (names.has(node.name)) used.add(node.name);
      return true;
    }
    if (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) || t.isNullLiteral(node)) return true;
    if (t.isBinaryExpression(node) || t.isLogicalExpression(node)) return visit(node.left) && visit(node.right);
    if (t.isUnaryExpression(node)) return visit(node.argument);
    if (t.isCallExpression(node)) return visit(node.callee) && node.arguments.every((argument) => !t.isSpreadElement(argument) && visit(argument));
    if (t.isMemberExpression(node)) return visit(node.object) && (!node.computed || visit(node.property));
    return false;
  };
  return visit(expression) && params.every((name) => used.has(name));
}

function readFunction(value: t.Node): InlineFunction | null {
  if (!t.isFunctionExpression(value) && !t.isArrowFunctionExpression(value)) return null;
  const params: string[] = [];
  for (const param of value.params) {
    if (!t.isIdentifier(param)) return null;
    params.push(param.name);
  }
  if (!params.length) return null;

  let result: t.Expression | null = null;
  if (t.isBlockStatement(value.body)) {
    const body = value.body.body;
    const last = body[body.length - 1];
    if (!t.isReturnStatement(last) || !last.argument) return null;
    result = last.argument;
    for (const statement of body.slice(0, -1)) {
      if (t.isFunctionDeclaration(statement)) continue;
      if (t.isExpressionStatement(statement) && t.isStringLiteral(statement.expression) && statement.expression.value === "use strict") continue;
      return null;
    }
  } else {
    result = value.body;
  }
  return result && safeReturn(result, params) ? { kind: "function", params, result } : null;
}

function readHelper(init: t.ObjectExpression): HelperMap {
  const helper = new Map<string, HelperProperty>();
  for (const property of init.properties) {
    if (!t.isObjectProperty(property)) continue;
    const name = !property.computed && t.isIdentifier(property.key)
      ? property.key.name
      : t.isStringLiteral(property.key) ? property.key.value : null;
    if (!name) continue;
    const fn = readFunction(property.value);
    if (fn) helper.set(name, fn);
    else if (t.isStringLiteral(property.value) || t.isNumericLiteral(property.value) || t.isBooleanLiteral(property.value) || t.isNullLiteral(property.value)) {
      helper.set(name, { kind: "literal", value: property.value });
    }
  }
  return helper;
}

function countUses(node: t.Node, names: Set<string>, result = new Map<string, number>()): Map<string, number> {
  if (t.isIdentifier(node)) {
    if (names.has(node.name)) result.set(node.name, (result.get(node.name) ?? 0) + 1);
  } else if (t.isBinaryExpression(node) || t.isLogicalExpression(node)) {
    countUses(node.left, names, result);
    countUses(node.right, names, result);
  } else if (t.isUnaryExpression(node)) countUses(node.argument, names, result);
  else if (t.isCallExpression(node)) {
    countUses(node.callee, names, result);
    for (const argument of node.arguments) if (!t.isSpreadElement(argument)) countUses(argument, names, result);
  } else if (t.isMemberExpression(node)) {
    countUses(node.object, names, result);
    if (node.computed) countUses(node.property, names, result);
  }
  return result;
}

function substitute(node: t.Node, replacements: Map<string, t.Expression>): t.Expression | null {
  if (t.isIdentifier(node)) return t.cloneNode(replacements.get(node.name) ?? node, true) as t.Expression;
  if (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) || t.isNullLiteral(node)) return t.cloneNode(node);
  if (t.isBinaryExpression(node) || t.isLogicalExpression(node)) {
    const left = substitute(node.left, replacements);
    const right = substitute(node.right, replacements);
    if (!left || !right) return null;
    return t.isBinaryExpression(node) ? t.binaryExpression(node.operator, left, right) : t.logicalExpression(node.operator, left, right);
  }
  if (t.isUnaryExpression(node)) {
    const argument = substitute(node.argument, replacements);
    return argument ? t.unaryExpression(node.operator, argument, node.prefix) : null;
  }
  if (t.isCallExpression(node)) {
    const callee = substitute(node.callee, replacements);
    if (!callee) return null;
    const args: t.Expression[] = [];
    for (const argument of node.arguments) {
      if (t.isSpreadElement(argument)) return null;
      const next = substitute(argument, replacements);
      if (!next) return null;
      args.push(next);
    }
    return t.callExpression(callee, args);
  }
  if (t.isMemberExpression(node)) {
    const object = substitute(node.object, replacements);
    if (!object) return null;
    const property = node.computed ? substitute(node.property, replacements) : node.property;
    if (!property) return null;
    return t.memberExpression(object, property as t.Expression | t.PrivateName, node.computed);
  }
  return null;
}

export const inlineObjectHelpers = defineRule({
  id: "inline.object-helpers",
  phase: "inline",
  apply(context) {
    const helpers = new Map<t.Node, HelperMap>();
    traverse(context.ast, {
      VariableDeclarator: {
        exit(path: NodePath<t.VariableDeclarator>) {
          if (!t.isIdentifier(path.node.id)) return;
          const binding = path.scope.getBinding(path.node.id.name);
          if (!binding) return;
          if (t.isObjectExpression(path.node.init)) {
            const helper = readHelper(path.node.init);
            if (helper.size) helpers.set(binding.path.node, helper);
          }
        },
      },
    });
    traverse(context.ast, {
      VariableDeclarator: {
        exit(path: NodePath<t.VariableDeclarator>) {
          if (!t.isIdentifier(path.node.id) || !t.isIdentifier(path.node.init)) return;
          const binding = path.scope.getBinding(path.node.id.name);
          const source = path.scope.getBinding(path.node.init.name);
          const helper = source ? helpers.get(source.path.node) : undefined;
          if (binding && helper) helpers.set(binding.path.node, helper);
        },
      },
    });

    let changes = 0;
    traverse(context.ast, {
      CallExpression: {
        exit(path) {
          if (!t.isMemberExpression(path.node.callee) || !t.isIdentifier(path.node.callee.object)) return;
          const binding = path.scope.getBinding(path.node.callee.object.name);
          const helper = binding ? helpers.get(binding.path.node) : undefined;
          const name = getMemberName(path.node.callee);
          const property = name && helper?.get(name);
          if (!property || property.kind !== "function") return;
          const args = path.node.arguments;
          if (args.length !== property.params.length || args.some(t.isSpreadElement)) return;
          const uses = countUses(property.result, new Set(property.params));
          for (const [param, count] of uses) {
            if (count > 1 && !isPureExpression(args[property.params.indexOf(param)])) return;
          }
          const replacements = new Map(property.params.map((param, index) => [param, args[index] as t.Expression]));
          const replacement = substitute(property.result, replacements);
          if (!replacement) return;
          path.replaceWith(replacement);
          changes++;
        },
      },
      MemberExpression: {
        exit(path) {
          if (!t.isIdentifier(path.node.object)) return;
          const binding = path.scope.getBinding(path.node.object.name);
          const helper = binding ? helpers.get(binding.path.node) : undefined;
          const name = getMemberName(path.node);
          const property = name && helper?.get(name);
          if (!property || property.kind !== "literal") return;
          if (isWriteTarget(path)) return;
          path.replaceWith(t.cloneNode(property.value, true));
          changes++;
        },
      },
    });
    return changes;
  },
});
