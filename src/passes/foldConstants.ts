import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
import type { Pass } from "../types.js";
import { evaluateLiteral, literalFromValue } from "../util.js";

const traverse = traversePkg.default || traversePkg;
const binaryOperators = new Set(["+", "-", "*", "/", "%", "<<", ">>", ">>>", "|", "&", "^"]);

export const foldConstants: Pass = {
  name: "foldConstants",
  run(ast) {
    let changed = false;
    traverse(ast, {
      BinaryExpression: {
        exit(path) {
          if (!binaryOperators.has(path.node.operator)) return;
          const left = evaluateLiteral(path.node.left);
          const right = evaluateLiteral(path.node.right);
          if (!left.confident || !right.confident) return;

          let value: unknown;
          if (path.node.operator === "+" && typeof left.value === "string" && typeof right.value === "string") {
            value = left.value + right.value;
          } else if (typeof left.value === "number" && typeof right.value === "number") {
            const a = left.value;
            const b = right.value;
            switch (path.node.operator) {
              case "+": value = a + b; break;
              case "-": value = a - b; break;
              case "*": value = a * b; break;
              case "/": value = a / b; break;
              case "%": value = a % b; break;
              case "<<": value = a << b; break;
              case ">>": value = a >> b; break;
              case ">>>": value = a >>> b; break;
              case "|": value = a | b; break;
              case "&": value = a & b; break;
              case "^": value = a ^ b; break;
            }
          }
          if (typeof value === "number" && !Number.isFinite(value)) return;
          if (value === undefined) return;
          path.replaceWith(literalFromValue(value));
          changed = true;
        },
      },
      UnaryExpression: {
        exit(path) {
          if (!["+", "-", "~", "!"].includes(path.node.operator)) return;
          const arg = evaluateLiteral(path.node.argument);
          if (!arg.confident) return;
          let value: unknown;
          const input = arg.value as any;
          switch (path.node.operator) {
            case "+": value = +input; break;
            case "-": value = -input; break;
            case "~": value = ~input; break;
            case "!": value = !input; break;
          }
          if (typeof value === "number" && !Number.isFinite(value)) return;
          path.replaceWith(literalFromValue(value));
          changed = true;
        },
      },
    });
    return changed;
  },
};

void t;
