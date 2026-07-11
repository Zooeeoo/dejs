import type * as t from "@babel/types";

/**
 * 站点指纹：描述待反混淆代码的特征，供 pass 识别使用。
 */
export interface Fingerprint {
  /** 解密函数调用的目标名，如某个混淆库导出的函数名 */
  decryptTargetName?: string;
  /** 外部提供的解密函数实现，用于在折叠时直接求值 */
  decryptFn?: (...args: (string | number)[]) => string;
}

/**
 * Pass 运行时上下文：每个 pass 在 run 时能访问的环境。
 */
export interface PassContext {
  /** 站点指纹 */
  fingerprint: Fingerprint;
  /** 错误回调；pass 内部出错时调用 */
  onError?: (error: PassError) => void;
}

/**
 * Pass 执行错误记录。
 */
export interface PassError {
  /** 出错的 pass 名 */
  pass: string;
  /** 捕获到的异常 */
  error: unknown;
}

/**
 * 高层 pass：基于 Babel 原生 AST 的跨节点语义重写单元。
 *
 * run 返回 true 表示本轮改了 AST，调度器会继续下一轮；
 * 返回 false 表示本轮未改动。
 */
export interface Pass {
  /** pass 名称，用于日志与错误报告 */
  name: string;
  /** 执行 pass；返回 true 表示 AST 有变化 */
  run(ast: t.File, context: PassContext): boolean;
}

/**
 * 流水线运行结果。
 */
export interface PipelineResult {
  /** 是否发生过任何变化 */
  changed: boolean;
  /** 是否已稳定（上一轮无任何 pass 改动） */
  stable: boolean;
  /** 实际执行的轮数 */
  rounds: number;
  /** 收集到的错误 */
  errors: PassError[];
}

/**
 * 流水线配置选项。
 */
export interface PipelineOptions {
  /** 按顺序执行的 pass 列表 */
  passes: Pass[];
  /** 站点指纹 */
  fingerprint?: Fingerprint;
  /** 不动点最大轮数，默认 20 */
  maxRounds?: number;
  /** 错误回调，收到 PassError 时调用 */
  onError?: (error: PassError) => void;
}
