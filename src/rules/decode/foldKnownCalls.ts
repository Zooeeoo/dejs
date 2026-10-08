import type * as t from "@babel/types";
import { defineNodeRule } from "../../engine/index.js";
import { literalFromValue } from "../../util.js";

/**
 * 已知调用折叠规则。
 *
 * 匹配 CallExpression，在 analyze 阶段委托 StaticValueService 对整
 * 个调用做静态求值。当求值成功且 resolver 标记为 replaceable 时，
 * rewrite 用求值结果对应的字面量替换原调用表达式。
 *
 * replaceable 是关键约束：StaticValueService 允许多种 resolver 返回
 * 值（字面量、数组、对象等），但只有显式标记 replaceable 的调用
 * 才能安全替换——目前仅 site.fingerprint-decrypt 这一个 resolver
 * 会标记 replaceable，因为站点解密函数是无副作用的纯映射。其他
 * resolver（如 string-split）返回值虽然可求值，但替换原调用会丢
 * 失运行时语义，故不在此规则处理。
 *
 * 另外本规则只接受原始类型（string / number / boolean / null）作为
 * 替换值，数组 / 对象结果交给专门规则（如 mergeObjectProperties、
 * unflattenSequenceSwitch）处理。
 */
export const foldKnownCalls = defineNodeRule<t.CallExpression, t.Expression>({
  id: "decode.known-calls",
  phase: "decode",
  requiresFreshScope: true,
  nodeTypes: "CallExpression",
  analyze(path, context) {
    const result = context.analysis.values.resolve(path);
    if (!result.confident || !result.replaceable) return null;
    if (typeof result.value !== "string" && typeof result.value !== "number" && typeof result.value !== "boolean" && result.value !== null) return null;
    return literalFromValue(result.value);
  },
  rewrite(replacement, path) {
    path.replaceWith(replacement);
  },
});
