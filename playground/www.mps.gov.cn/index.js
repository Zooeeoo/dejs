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
import { rules } from "../rule.js";
import { deobfuscate, loadFingerprint } from "../util.js";

const directory = dirname(fileURLToPath(import.meta.url));
const siteRule = rules["www.mps.gov.cn"];

const [fingerprintSource, source] = await Promise.all([
  readFile(join(directory, "fingerprint.js"), "utf8"),
  readFile(join(directory, "source-obfuscated.js"), "utf8"),
]);

const fingerprint = loadFingerprint(fingerprintSource);
await deobfuscate(
  source,
  fingerprint,
  siteRule.decryptTargetName,
  directory,
  siteRule.rules,
);
