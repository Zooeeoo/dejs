import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { Pass } from "../types.js";
import { evaluateLiteral } from "../util.js";

const traverse = traversePkg.default || traversePkg;

export const foldConditions: Pass = {
  name: "foldConditions",
  run(ast) {
    let changed = false;
    traverse(ast, {
      IfStatement: {
        exit(path) {
          const result = evaluateLiteral(path.node.test);
          if (!result.confident) return;
          const selected = result.value ? path.node.consequent : path.node.alternate;
          if (selected) path.replaceWith(t.cloneNode(selected, true));
          else path.remove();
          changed = true;
        },
      },
      ConditionalExpression: {
        exit(path) {
          const result = evaluateLiteral(path.node.test);
          if (!result.confident) return;
          path.replaceWith(t.cloneNode(result.value ? path.node.consequent : path.node.alternate, true));
          changed = true;
        },
      },
    });
    return changed;
  },
};
