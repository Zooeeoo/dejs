import { defineNodeRule } from "../../engine/index.js";

/**
 * 字符串字面量规范化规则。
 *
 * 匹配 StringLiteral 节点，在 rewrite 阶段删除 Babel 解析时附加的
 * `extra` 元信息（如原始字面量片段、raw / rawValue 等）。
 *
 * 为什么需要：@babel/parser 解析字符串字面量时会保留原始书写形式
 * （例如 `\x41`、`\u0041`、带多余转义的写法）到 `node.extra`，
 * 使用 @babel/generator 生成源码时优先使用 `extra.raw`，导致反混
 * 淆结果仍保留原始转义形式，看起来像没处理过。删掉 `extra` 后，
 * generator 会用规范化的 value 重新生成普通字符串字面量。
 *
 * 规则很轻量：analyze 只要节点有 `extra` 就返回空对象作为通过信号，
 * rewrite 无条件删除 `extra`。放在 normalize 阶段最前面，保证后续
 * 规则看到的是干净的字面量。
 */
export const normalizeStrings = defineNodeRule({
  id: "normalize.strings",
  phase: "normalize",
  nodeTypes: "StringLiteral",
  analyze(path) {
    return path.isStringLiteral() && path.node.extra ? {} : null;
  },
  rewrite(_analysis, path) {
    if (path.isStringLiteral()) delete path.node.extra;
  },
});
