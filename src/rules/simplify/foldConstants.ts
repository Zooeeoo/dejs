import * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { evaluateLiteral, literalFromValue } from "../../util.js";

/** 支持静态折叠的二元运算符（算术与位运算，不含比较与逻辑）。 */
const binaryOperators = new Set(["+", "-", "*", "/", "%", "<<", ">>", ">>>", "|", "&", "^"]);

/**
 * 静态折叠二元表达式。
 *
 * 仅处理 {@link binaryOperators} 内的运算符，左右两侧必须可静态求值。
 * `+` 对字符串做拼接；其余运算符仅作用于数字。结果为非有限数字
 * （如 `1/0`）时返回 null，避免写出 Infinity 字面量。
 *
 * @param node - 待折叠的 BinaryExpression 节点
 * @returns 折叠后的字面量表达式，无法折叠时返回 null
 */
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

/**
 * 静态折叠一元表达式。
 *
 * 支持 `+ - ~ !` 四种运算符，操作数必须可静态求值。结果为非有限
 * 数字时返回 null。
 *
 * @param node - 待折叠的 UnaryExpression 节点
 * @returns 折叠后的字面量表达式，无法折叠时返回 null
 */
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

/**
 * 常量折叠规则。
 *
 * 匹配 BinaryExpression 和 UnaryExpression，在 analyze 阶段尝试静态
 * 求值，成功后 rewrite 用结果字面量替换原节点。用于消除混淆代码中
 * 常见的 `1+2`、`!0`、`"a"+"b"` 这类可静态计算的冗余表达式。
 *
 * 比较运算符（`===`、`<` 等）不在此规则处理：它们的结果是布尔值，
 * 留给 foldConditions 在条件位置间接消费。
 */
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
