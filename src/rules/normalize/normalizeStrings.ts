import { defineNodeRule } from "../../engine/index.js";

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
