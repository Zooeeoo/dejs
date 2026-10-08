import fs from "node:fs";
import path from "node:path";
import parserPkg from "@babel/parser";
import generatorPkg from "@babel/generator";
import type * as t from "@babel/types";
import { runPipeline } from "./engine/index.js";
import { coreProfile } from "./profiles/index.js";
import type { AnalysisProviders } from "./analysis/index.js";
import type {
  PipelineResult,
  Rule,
  RuleDiagnostic,
  RuleError,
} from "./engine/index.js";
import type { Fingerprint, Profile } from "./profile.js";

const parser = (parserPkg as typeof parserPkg & { default?: typeof parserPkg }).default ?? parserPkg;
const generate = (generatorPkg as typeof generatorPkg & { default?: typeof generatorPkg }).default ?? generatorPkg;

/**
 * 反混淆运行的完整选项。
 *
 * 规则来源优先级：options.rules > profile.rules > coreProfile.rules；
 * fingerprint 与 Provider 在 Profile 基础上叠加调用级配置。
 */
export interface Options {
  profile?: Profile;
  rules?: readonly Rule[];
  fingerprint?: Fingerprint;
  providers?: AnalysisProviders;
  maxRounds?: number;
  parserOptions?: Record<string, unknown>;
  generatorOptions?: Record<string, unknown>;
  onError?: (error: RuleError) => void;
  onDiagnostic?: (diagnostic: RuleDiagnostic) => void;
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
 * 默认保留注释、非紧凑输出，并以可读形式输出 Unicode：
 * `@babel/generator` 走 jsesc 默认配置时会把所有非 ASCII 字符转义成
 * `\uXXXX` / `\xXX`，使刚还原出来的中文文案（如"輕觸按鈕進行驗證"）
 * 又变回不可读形式，与反混淆目标相悖。`jsescOption.minimal` 只转义
 * 语法上必须转义的字符。调用方仍可通过 options 覆盖。
 *
 * @param ast - Babel File 节点
 * @param options - 透传给 @babel/generator 的额外选项
 * @returns 生成的源码字符串
 */
export function generateSource(ast: t.File, options: Record<string, unknown> = {}): string {
  return generate(ast, {
    comments: true,
    compact: false,
    jsescOption: { minimal: true },
    ...options,
  }).code;
}

/**
 * 对源码字符串执行反混淆。
 *
 * 流程：parse → runPipeline → generate。
 * 规则来源、Provider 与 fingerprint 合并规则见 {@link Options}。
 *
 * @param source - 待反混淆的源码字符串
 * @param options - 运行选项
 * @returns 反混淆结果（含 AST、源码与流水线元信息）
 */
export function deobfuscate(source: string, options: Options = {}): Result {
  const ast = parseSource(source, options.parserOptions);
  const profile = options.profile ?? coreProfile;
  const providers: AnalysisProviders = {
    valueResolvers: [
      ...(options.providers?.valueResolvers ?? []),
      ...(profile.providers?.valueResolvers ?? []),
    ],
  };
  const result = runPipeline(ast, {
    rules: options.rules ?? profile.rules,
    fingerprint: { ...profile.fingerprint, ...options.fingerprint },
    providers,
    source,
    maxRounds: options.maxRounds,
    onError: options.onError,
    onDiagnostic: options.onDiagnostic,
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
  if (result.errors.length || !result.stable) {
    throw new Error("deobfuscation failed or did not converge; output was not written");
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, result.code, "utf8");
  return result;
}
