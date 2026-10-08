import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { NodePath } from "@babel/traverse";
import { defineRule } from "../../engine/index.js";

const traverse = traversePkg.default || traversePkg;

/** 可省略引号的属性名：合法的标识符形态（含 `$` 与 `_`）。 */
const identifierNamePattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * 属性语法规范化规则。
 *
 * 混淆器把属性名一律写成字符串字面量（`Object["create"]`、`{"lib": {}}`），
 * 这既是刻意的阅读干扰，也让内联规则难以把 `obj["helper"]()` 与
 * `obj.helper` 当作同一件事。本规则把"本身就是合法标识符"的字符串属性名
 * 改写成标识符形态：
 *
 * ```js
 * Object["create"];            // → Object.create
 * t["lib"] = {};               // → t.lib = {}
 * {"extend": function () {}}   // → {extend: function () {}}
 * ```
 *
 * 只处理非计算属性且名字匹配标识符的场合：数字键（`arr["0"]`）、含连字符或
 * 空格的键（`obj["data-id"]`）、以及计算属性（`obj[expr]`）都原样保留，
 * 因为它们换成点号写法会改变语义或无法通过语法检查。
 *
 * 放在 cleanup 阶段是有意为之：此时解码与内联都已完成，改写不会再影响
 * 其它规则基于字符串属性名做的判定。
 */
export const normalizePropertySyntax = defineRule({
  id: "cleanup.property-syntax",
  phase: "cleanup",
  apply(context) {
    let changes = 0;

    const toIdentifierKey = (key: t.Expression | t.PrivateName): t.Identifier | null =>
      t.isStringLiteral(key) && identifierNamePattern.test(key.value) ? t.identifier(key.value) : null;

    traverse(context.ast, {
      MemberExpression: {
        exit(path: NodePath<t.MemberExpression>) {
          const node = path.node;
          if (!node.computed) return;
          const key = toIdentifierKey(node.property);
          if (!key) return;
          node.computed = false;
          node.property = key;
          changes++;
        },
      },
      ObjectProperty: {
        exit(path: NodePath<t.ObjectProperty>) {
          const node = path.node;
          if (node.computed) return;
          const key = toIdentifierKey(node.key);
          if (!key) return;
          node.key = key;
          changes++;
        },
      },
      ObjectMethod: {
        exit(path: NodePath<t.ObjectMethod>) {
          const node = path.node;
          if (node.computed) return;
          const key = toIdentifierKey(node.key);
          if (!key) return;
          node.key = key;
          changes++;
        },
      },
      ClassMethod: {
        exit(path: NodePath<t.ClassMethod>) {
          const node = path.node;
          if (node.computed || t.isPrivateName(node.key)) return;
          const key = toIdentifierKey(node.key);
          if (!key) return;
          node.key = key;
          changes++;
        },
      },
    });

    return changes;
  },
});
