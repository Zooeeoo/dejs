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
import { rules } from "../../rule.js";
import { deobfuscate, loadFingerprint } from "../../util.js";

const directory = dirname(fileURLToPath(import.meta.url));
const siteRule = rules["match.yuanrenxue.cn/2"];

const [fingerprintSource, source] = await Promise.all([
  readFile(join(directory, "fingerprint.js"), "utf8"),
  readFile(join(directory, "source-obfuscated.js"), "utf8"),
]);

const fingerprint = loadFingerprint(fingerprintSource, "$dbsm_0x536d");
await deobfuscate(
  source,
  fingerprint,
  siteRule.decryptTargetName,
  directory,
  siteRule.rules,
);
