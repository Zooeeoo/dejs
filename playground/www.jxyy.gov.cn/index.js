/**
 * @website https://www.jxyy.gov.cn
 * @input ./source-obfuscated.js
 * @output ./source-deobfuscated.js
 *
 * @bun bun playground/www.jxyy.gov.cn/index.js
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rules } from "../rule.js";
import { deobfuscate, loadFingerprint } from "../util.js";

const directory = dirname(fileURLToPath(import.meta.url));
const siteRule = rules["www.jxyy.gov.cn"];

const [fingerprintSource, source] = await Promise.all([
  readFile(join(directory, "fingerprint.js"), "utf8"),
  readFile(join(directory, "source-obfuscated.js"), "utf8"),
]);

await deobfuscate(
  source,
  loadFingerprint(fingerprintSource),
  siteRule.decryptTargetName,
  directory,
  siteRule.rules,
);
