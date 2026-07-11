import * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { evaluateLiteral, literalFromValue } from "../../util.js";

const binaryOperators = new Set(["+", "-", "*", "/", "%", "<<", ">>", ">>>", "|", "&", "^"]);

function foldBinary(node: t.BinaryExpression): t.Expression | null {
  if (!binaryOperators.has(node.operator)) return null;
  const left = evaluateLiteral(node.left);
  const right = evaluateLiteral(node.right);
  if (!left.confident || !right.confident) return null;

  let value: unknown;
  if (node.operator === "+" && typeof left.value === "string" && typeof right.value === "string") {
    value = left.value + right.value;
  } else if (typeof left.value === "number" && typeof right.value === "number") {
    const first = left.value;
    const second = right.value;
    switch (node.operator) {
      case "+": value = first + second; break;
      case "-": value = first - second; break;
      case "*": value = first * second; break;
      case "/": value = first / second; break;
      case "%": value = first % second; break;
      case "<<": value = first << second; break;
      case ">>": value = first >> second; break;
      case ">>>": value = first >>> second; break;
      case "|": value = first | second; break;
      case "&": value = first & second; break;
      case "^": value = first ^ second; break;
    }
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value === undefined ? null : literalFromValue(value);
}

function foldUnary(node: t.UnaryExpression): t.Expression | null {
  if (!["+", "-", "~", "!"].includes(node.operator)) return null;
  const argument = evaluateLiteral(node.argument);
  if (!argument.confident) return null;
  const input = argument.value as any;
  let value: unknown;
  switch (node.operator) {
    case "+": value = +input; break;
    case "-": value = -input; break;
    case "~": value = ~input; break;
    case "!": value = !input; break;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value === undefined ? null : literalFromValue(value);
}

export const foldConstants = defineNodeRule<t.BinaryExpression | t.UnaryExpression, t.Expression>({
  id: "simplify.constants",
  phase: "simplify",
  nodeTypes: ["BinaryExpression", "UnaryExpression"],
  analyze(path) {
    if (path.isBinaryExpression()) return foldBinary(path.node);
    if (path.isUnaryExpression()) return foldUnary(path.node);
    return null;
  },
  rewrite(replacement, path) {
    path.replaceWith(replacement);
  },
});
