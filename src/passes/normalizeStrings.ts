import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { Pass } from "../types.js";

const traverse = traversePkg.default || traversePkg;

export const normalizeStrings: Pass = {
  name: "normalizeStrings",
  run(ast) {
    let changed = false;
    traverse(ast, {
      StringLiteral(path) {
        if (!path.node.extra) return;
        delete path.node.extra;
        changed = true;
      },
    });
    return changed;
  },
};

void t;
