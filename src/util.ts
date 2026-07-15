import * as t from "@babel/types";
import generatorPkg from "@babel/generator";
import parserPkg from "@babel/parser";

const parser = (parserPkg as typeof parserPkg & { default?: typeof parserPkg }).default ?? parserPkg;
const generate = (generatorPkg as typeof generatorPkg & { default?: typeof generatorPkg }).default ?? generatorPkg;

/**
 * 将 JavaScript 源码生成紧凑形式。
 *
 * 仅移除注释和非必要空白，不会改写变量名或执行语义级优化。适合在运行
 * 带有格式化检测的浏览器脚本前，将可读源码转换为接近浏览器线上版本的形式。
 *
 * @param source - 待压缩的 JavaScript 源码
 * @returns 去除注释、换行和非必要空白后的源码
 */
export function compressJavaScript(source: string): string {
  const ast = parser.parse(source, {
    sourceType: "unambiguous",
    allowReturnOutsideFunction: true,
  });
  return generate(ast, { comments: false, compact: true }).code;
}

/**
 * 把 JS 值转成 Babel 字面量 AST 节点。
 *
 * 支持 string / number / boolean / null，其余类型抛错。
 *
 * @param value - 待转换的 JS 值
 * @returns 对应的 Babel 字面量表达式节点
 * @throws {Error} 当 value 是不支持的类型时抛出
 */
export function literalFromValue(value: unknown): t.Expression {
  if (typeof value === "string") return t.stringLiteral(value);
  if (typeof value === "number" && Number.isFinite(value)) {
    return t.numericLiteral(value);
  }
  if (typeof value === "boolean") return t.booleanLiteral(value);
  if (value === null) return t.nullLiteral();
  throw new Error(`unsupported literal value: ${String(value)}`);
}

/**
 * 静态求值一个 Babel 节点。
 *
 * 递归处理字面量、一元表达式（! + - ~）、二元表达式（算术 / 比较 / 位运算）
 * 和逻辑表达式（&& ||）。当节点不可静态求值时返回 `{ confident: false }`。
 *
 * @param node - 待求值的 Babel 节点
 * @returns `{ confident, value }`：confident 为 true 时 value 为求值结果
 */
export function evaluateLiteral(
  node: t.Node,
): { confident: boolean; value?: unknown } {
  if (
    t.isStringLiteral(node) ||
    t.isNumericLiteral(node) ||
    t.isBooleanLiteral(node)
  ) {
    return { confident: true, value: node.value };
  }
  if (t.isNullLiteral(node)) return { confident: true, value: null };

  if (t.isUnaryExpression(node)) {
    const arg = evaluateLiteral(node.argument);
    if (!arg.confident) return { confident: false };
    switch (node.operator) {
      case "!":
        return { confident: true, value: !arg.value };
      case "+":
        return { confident: true, value: +((arg.value as any) ?? 0) };
      case "-":
        return { confident: true, value: -((arg.value as any) ?? 0) };
      case "~":
        return { confident: true, value: ~((arg.value as any) ?? 0) };
      default:
        return { confident: false };
    }
  }

  if (t.isBinaryExpression(node)) {
    const left = evaluateLiteral(node.left);
    const right = evaluateLiteral(node.right);
    if (!left.confident || !right.confident) return { confident: false };
    const a = left.value as any;
    const b = right.value as any;
    switch (node.operator) {
      case "===": return { confident: true, value: a === b };
      case "!==": return { confident: true, value: a !== b };
      case "==": return { confident: true, value: a == b };
      case "!=": return { confident: true, value: a != b };
      case "<": return { confident: true, value: a < b };
      case "<=": return { confident: true, value: a <= b };
      case ">": return { confident: true, value: a > b };
      case ">=": return { confident: true, value: a >= b };
      case "+": return { confident: true, value: a + b };
      case "-": return { confident: true, value: a - b };
      case "*": return { confident: true, value: a * b };
      case "/": return { confident: true, value: a / b };
      case "%": return { confident: true, value: a % b };
      case "|": return { confident: true, value: a | b };
      case "&": return { confident: true, value: a & b };
      case "^": return { confident: true, value: a ^ b };
      case "<<": return { confident: true, value: a << b };
      case ">>": return { confident: true, value: a >> b };
      case ">>>": return { confident: true, value: a >>> b };
      default: return { confident: false };
    }
  }

  if (t.isLogicalExpression(node)) {
    const left = evaluateLiteral(node.left);
    if (!left.confident) return { confident: false };
    if (node.operator === "&&") {
      if (!left.value) return { confident: true, value: false };
      const right = evaluateLiteral(node.right);
      return right.confident
        ? { confident: true, value: !!right.value }
        : { confident: false };
    }
    if (node.operator === "||") {
      if (left.value) return { confident: true, value: true };
      const right = evaluateLiteral(node.right);
      return right.confident
        ? { confident: true, value: !!right.value }
        : { confident: false };
    }
  }

  return { confident: false };
}

/**
 * 判断表达式是否无副作用（pure）。
 *
 * 纯表达式可以安全地被删除、复制或内联而不影响程序行为。
 * 递归检查标识符、字面量、一元 / 二元 / 逻辑 / 条件 / 序列 /
 * 数组 / 对象 / 模板字面量等节点；遇到函数表达式视为纯（不调用）。
 *
 * @param node - 待检查的 Babel 节点，null / undefined 视为纯
 * @returns true 表示表达式无副作用
 */
export function isPureExpression(node: t.Node | null | undefined): boolean {
  if (!node) return true;
  if (
    t.isIdentifier(node) ||
    t.isThisExpression(node) ||
    t.isSuper(node) ||
    t.isStringLiteral(node) ||
    t.isNumericLiteral(node) ||
    t.isBooleanLiteral(node) ||
    t.isNullLiteral(node) ||
    t.isRegExpLiteral(node)
  ) return true;
  if (t.isFunctionExpression(node) || t.isArrowFunctionExpression(node)) return true;
  if (t.isUnaryExpression(node)) return node.operator !== "delete" && isPureExpression(node.argument);
  if (t.isBinaryExpression(node) || t.isLogicalExpression(node)) {
    return isPureExpression(node.left) && isPureExpression(node.right);
  }
  if (t.isConditionalExpression(node)) {
    return isPureExpression(node.test) && isPureExpression(node.consequent) && isPureExpression(node.alternate);
  }
  if (t.isSequenceExpression(node)) return node.expressions.every(isPureExpression);
  if (t.isArrayExpression(node)) {
    return node.elements.every((element) => !element || (!t.isSpreadElement(element) && isPureExpression(element)));
  }
  if (t.isObjectExpression(node)) {
    return node.properties.every((property) =>
      t.isObjectProperty(property) &&
      (!property.computed || isPureExpression(property.key)) &&
      isPureExpression(property.value),
    );
  }
  if (t.isTemplateLiteral(node)) return node.expressions.every(isPureExpression);
  return false;
}

/**
 * 提取 MemberExpression 的属性名（当可静态确定时）。
 *
 * 处理两种形式：`obj.prop`（非计算，Identifier）与 `obj["prop"]`
 * （计算，StringLiteral）。动态属性访问返回 null。
 *
 * @param node - MemberExpression 节点
 * @returns 属性名字符串，无法确定时返回 null
 */
export function getMemberName(node: t.MemberExpression): string | null {
  if (!node.computed && t.isIdentifier(node.property)) return node.property.name;
  if (node.computed && t.isStringLiteral(node.property)) return node.property.value;
  return null;
}
