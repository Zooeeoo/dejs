/**
 * @author zephyr
 * @date 2026-09-30
 * @website https://demos.geetest.com 极验验证码演示站
 * @description javascript-obfuscator 定制变体
 *
 * @input ./source/*.js
 * @output ./deobfuscation/<name>-deob.js
 *
 * @bun bun playground\demos.geetest.com\index.js
 * @node node playground\demos.geetest.com\index.js
 */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  coreRules,
  deobfuscate,
  foldRuntimeTables,
  freezeFunctionSource,
  mergeObjectProperties,
  normalizePropertySyntax,
  pruneUnusedBindings,
  unflattenIntegerSwitch,
  unflattenSequenceSwitch,
} from "#dejs";
import { createLogger } from "../logger.js";

const log = createLogger("deobfuscate");
const directory = dirname(fileURLToPath(import.meta.url));
const sourceDirectory = join(directory, "source");
const outputDirectory = join(directory, "deobfuscation");

// ── 站点规则 ──────────────────────────────────────────────────────────
// 各版本共享同一套混淆器：命名空间对象上挂两个立即执行的工厂（字符串表 / 引用等价类表）
// 与两个入口代理，调用点被复制成大量别名并用 ['mark'].concat(fn) 包裹。命名空间名与工厂
// 参数逐版本变化，规则全靠行为探测识别，无需逐版本配置；样本没有外置解密函数，因此
// 不配置 decryptTargetName / decryptFn。
//
// fingerprint.runtimeTableExecution: 表工厂外壳已人工核验（无参立即执行、访问器纯映射、
//   初始化先于访问），显式声明 trusted 才允许 decode.runtime-tables 在受限子进程中求值；
//   子进程与 VM 只是资源限制，不是恶意代码沙箱
// rules: 该站点适用的规则组合（coreRules 为 6 条默认规则）
const fingerprint = { runtimeTableExecution: "trusted" };
const rules = [
  ...coreRules,
  freezeFunctionSource,
  foldRuntimeTables,
  mergeObjectProperties,
  unflattenIntegerSwitch,
  unflattenSequenceSwitch,
  pruneUnusedBindings,
  normalizePropertySyntax,
];

await mkdir(outputDirectory, { recursive: true });

const samples = (await readdir(sourceDirectory))
  .filter((name) => extname(name) === ".js")
  .sort();

if (!samples.length) log.warn("source/ 下没有 .js 样本");

for (const sample of samples) {
  const source = await readFile(join(sourceDirectory, sample), "utf8");
  const name = basename(sample, extname(sample));

  const result = deobfuscate(source, {
    rules,
    fingerprint,
    onError: ({ rule, error }) =>
      log.error(`${rule}: ${error instanceof Error ? error.message : String(error)}`),
    onDiagnostic: (diagnostic) => {
      if (diagnostic.level === "warning") log.warn(`[${diagnostic.rule}] ${diagnostic.message}`);
    },
  });

  if (result.errors.length) {
    throw new AggregateError(
      result.errors.map(({ error }) => error),
      `deobfuscate failed: ${sample}`,
    );
  }

  const output = join(outputDirectory, `${name}-deob.js`);
  await writeFile(output, result.code, "utf8");
  log.success(
    `${sample} -> ${name}-deob.js (${result.code.length}/${source.length} bytes, ` +
      `${result.rounds} rounds, stable=${result.stable})`,
  );
}
