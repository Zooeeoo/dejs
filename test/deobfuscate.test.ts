import { describe, expect, test } from "bun:test";
import {
  coreRules,
  mergeObjectProperties,
  pruneUnusedBindings,
  unflattenSequenceSwitch,
  deobfuscate,
} from "#dejs";

const rules = [
  ...coreRules,
  mergeObjectProperties,
  unflattenSequenceSwitch,
  pruneUnusedBindings,
];

describe("reconstruct.sequence-switch", () => {
  test("回收被 clone 型改写包裹的调度表声明", () => {
    // 死分支 + 控制流平坦化：simplify.conditions 先 cloneNode 重建 else 分支，
    // 再去平坦化。若作用域快照未刷新，调度表声明会作为死代码残留。
    const source = `
function seq() {
  for (var i = 0; i < 2; i++) {
    if ("a" + "b" === "x" + "y") {
      return 1;
    } else {
      var order = "1|0".split("|");
      var index = 0;
      while (!![]) {
        switch (order[index++]) {
        case "1":
          i += 1;
          continue;
        case "0":
          i += 2;
          continue;
        }
        break;
      }
    }
  }
  return i;
}
seq();
`;
    const result = deobfuscate(source, { rules, fingerprint: {} });

    expect(result.errors).toEqual([]);
    expect(result.code).not.toContain("var order");
    expect(result.code).not.toContain("switch");
    expect(result.code).not.toContain("while");
    expect(result.code).toContain("i += 1;");
    expect(result.code).toContain("i += 2;");
  });
});

describe("cleanup.unused-bindings", () => {
  test("删除初始值为内建非变异调用的未引用声明", () => {
    const source = `
function table() {
  var lookup = "a|b|c".split("|");
  return 1;
}
table();
`;
    const result = deobfuscate(source, { rules, fingerprint: {} });

    expect(result.errors).toEqual([]);
    expect(result.code).not.toContain("var lookup");
    expect(result.code).toContain("return 1;");
  });

  test("保留初始值有副作用的未引用声明", () => {
    const source = `
function sideEffect() {
  var ignored = mutate();
  return 1;
}
sideEffect();
`;
    const result = deobfuscate(source, { rules, fingerprint: {} });

    expect(result.code).toContain("var ignored = mutate();");
  });
});
