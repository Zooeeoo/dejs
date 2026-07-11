import fs from "node:fs";
import path from "node:path";
import parserPkg from "@babel/parser";
import generatorPkg from "@babel/generator";
import type * as t from "@babel/types";
import { runPipeline } from "./pipeline.js";
import { corePasses } from "./passes/index.js";
import type { Fingerprint, Pass, PassError, PipelineResult } from "./types.js";

const parser = (parserPkg as typeof parserPkg & { default?: typeof parserPkg }).default ?? parserPkg;
const generate = (generatorPkg as typeof generatorPkg & { default?: typeof generatorPkg }).default ?? generatorPkg;

/**
 * 用户配置的预设：一组 pass 与站点指纹，可被 Options 引用。
 */
export interface Profile {
  passes?: Pass[];
  fingerprint?: Fingerprint;
}

/**
 * 反混淆运行的完整选项。
 *
 * pass 来源优先级：options.passes > profile.passes > corePasses；
 * fingerprint 采取 profile 与 options 浅合并。
 */
export interface Options {
  profile?: Profile;
  passes?: Pass[];
  fingerprint?: Fingerprint;
  maxRounds?: number;
  parserOptions?: Record<string, unknown>;
  generatorOptions?: Record<string, unknown>;
  onError?: (error: PassError) => void;
}

/**
 * 反混淆结果：在 PipelineResult 基础上附带最终的 AST 与生成的源码。
 */
export interface Result extends PipelineResult {
  ast: t.File;
  code: string;
}

/**
 * 把源码字符串解析为 Babel AST。
 *
 * 默认 sourceType 为 "unambiguous"，允许函数外 return，
 * 适配混淆代码中常见的裸 return / IIFE 包裹写法。
 *
 * @param source - 源码字符串
 * @param options - 透传给 @babel/parser 的额外选项
 * @returns 解析后的 File 节点
 */
export function parseSource(source: string, options: Record<string, unknown> = {}): t.File {
  return parser.parse(source, {
    sourceType: "unambiguous",
    allowReturnOutsideFunction: true,
    ...options,
  }) as unknown as t.File;
}

/**
 * 把 AST 生成回源码字符串。
 *
 * 默认保留注释、非紧凑输出。
 *
 * @param ast - Babel File 节点
 * @param options - 透传给 @babel/generator 的额外选项
 * @returns 生成的源码字符串
 */
export function generateSource(ast: t.File, options: Record<string, unknown> = {}): string {
  return generate(ast, { comments: true, compact: false, ...options }).code;
}

/**
 * 对源码字符串执行反混淆。
 *
 * 流程：parse → runPipeline → generate。
 * pass 来源与 fingerprint 合并规则见 {@link Options}。
 *
 * @param source - 待反混淆的源码字符串
 * @param options - 运行选项
 * @returns 反混淆结果（含 AST、源码与流水线元信息）
 */
export function deobfuscate(source: string, options: Options = {}): Result {
  const ast = parseSource(source, options.parserOptions);
  const profile = options.profile ?? {};
  const result = runPipeline(ast, {
    passes: options.passes ?? profile.passes ?? corePasses,
    fingerprint: { ...profile.fingerprint, ...options.fingerprint },
    maxRounds: options.maxRounds,
    onError: options.onError,
  });
  return { ...result, ast, code: generateSource(ast, options.generatorOptions) };
}

/**
 * 对文件执行反混淆并写出结果。
 *
 * 读取 input 文件内容，调用 {@link deobfuscate}，
 * 然后把生成的源码写入 output（父目录不存在则自动创建）。
 *
 * @param input - 输入文件路径
 * @param output - 输出文件路径
 * @param options - 运行选项
 * @returns 反混淆结果（含 AST、源码与流水线元信息）
 */
export function deobfuscateFile(input: string, output: string, options: Options = {}): Result {
  const result = deobfuscate(fs.readFileSync(input, "utf8"), options);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, result.code, "utf8");
  return result;
}
