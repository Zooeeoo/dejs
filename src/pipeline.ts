import type * as t from "@babel/types";
import type { Pass, PassError, PipelineOptions, PipelineResult } from "./types.js";

/**
 * 运行反混淆流水线：反复执行 pass 列表直到不动点或达到最大轮数。
 *
 * 每轮按顺序跑完所有 pass，只要任一 pass 改了 AST 就继续下一轮；
 * 一整轮无改动则停止。pass 抛出的错误被捕获并记入 errors，不中断流水线。
 *
 * @param ast - Babel File 节点，会被原地修改
 * @param options - 流水线配置
 * @returns 变化情况、是否稳定、轮数与错误列表
 */
export function runPipeline(
  ast: t.File,
  options: PipelineOptions,
): PipelineResult {
  const maxRounds = options.maxRounds ?? 20;
  const errors: PassError[] = [];
  const context = {
    fingerprint: options.fingerprint ?? {},
    onError: (error: PassError) => {
      errors.push(error);
      options.onError?.(error);
    },
  };

  let changed = false;
  let round = 0;
  let roundChanged = true;

  while (roundChanged && round < maxRounds) {
    round++;
    roundChanged = false;

    for (const pass of options.passes) {
      try {
        if (pass.run(ast, context)) {
          changed = true;
          roundChanged = true;
        }
      } catch (error) {
        context.onError({ pass: pass.name, error });
      }
    }
  }

  return { changed, stable: !roundChanged, rounds: round, errors };
}
