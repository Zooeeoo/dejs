/**
 * @author zephyr
 * @date 2026-07-15
 * @website https://match.yuanrenxue.cn/match/2 猿人学第二题
 * @description OB 混淆
 *
 * @input ./source-obfuscated.js
 * @output ./source-deobfuscated.js
 *
 * @bun bun playground\match.yuanrenxue.cn\2\index.js
 * @node node playground\match.yuanrenxue.cn\2\index.js
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { coreRules, pruneUnusedBindings, unflattenSequenceSwitch } from "#dejs";
import { deobfuscate, loadFingerprint } from "../../util.js";

const directory = dirname(fileURLToPath(import.meta.url));

// ── 站点规则 ──────────────────────────────────────────────────────────
// decryptTargetName: 站点解密函数的标识符名称，同时用于提取指纹绑定
// rules: 该站点适用的规则组合（coreRules 为 6 条默认规则）
const decryptTargetName = "$dbsm_0x536d";
const rules = [...coreRules, unflattenSequenceSwitch, pruneUnusedBindings];

const [fingerprintSource, source] = await Promise.all([
  readFile(join(directory, "fingerprint.js"), "utf8"),
  readFile(join(directory, "source-obfuscated.js"), "utf8"),
]);

const fingerprint = loadFingerprint(fingerprintSource, decryptTargetName);
await deobfuscate(source, fingerprint, decryptTargetName, directory, rules);
