/**
 * @author zephyr
 * @date 2026-07-15
 * @website https://www.mps.gov.cn:9080/ 中国公安部
 * @description 加速乐
 *
 * @input ./source-obfuscated.js
 * @output ./source-deobfuscated.js
 *
 * @bun bun playground\www.mps.gov.cn\index.js
 * @node node playground\www.mps.gov.cn\index.js
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  coreRules,
  mergeObjectProperties,
  pruneUnusedBindings,
  unflattenSequenceSwitch,
} from "#dejs";
import { deobfuscate, loadFingerprint } from "../util.js";

const directory = dirname(fileURLToPath(import.meta.url));

// ── 站点规则 ──────────────────────────────────────────────────────────
// decryptTargetName: 站点解密函数的标识符名称
// rules: 该站点适用的规则组合（coreRules 为 6 条默认规则）
const decryptTargetName = "_0x494e";
const rules = [
  ...coreRules,
  mergeObjectProperties,
  unflattenSequenceSwitch,
  pruneUnusedBindings,
];

const [fingerprintSource, source] = await Promise.all([
  readFile(join(directory, "fingerprint.js"), "utf8"),
  readFile(join(directory, "source-obfuscated.js"), "utf8"),
]);

const fingerprint = loadFingerprint(fingerprintSource);
await deobfuscate(source, fingerprint, decryptTargetName, directory, rules);
