import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compressJavaScript, deobfuscate as deobfuscateCore } from "#dejs";
import { createLogger } from "./logger.js";

const log = createLogger("deobfuscate");

export function loadFingerprint(source, varName) {
  const compressed = compressJavaScript(source);
  if (varName != null) {
    return Function(`${compressed};return ${varName};`)();
  }
  const match = /export\{([A-Za-z_$][\w$]*) as fingerprint\};?$/.exec(compressed);
  if (!match) throw new Error("fingerprint.js must export a binding named fingerprint");
  return Function(`${compressed.slice(0, match.index)}return ${match[1]};`)();
}

export async function deobfuscate(source, fingerprint, decryptTargetName, directory, rules) {
  const result = deobfuscateCore(source, {
    fingerprint: { decryptTargetName, decryptFn: fingerprint },
    rules,
  });

  if (result.errors.length) {
    for (const { error } of result.errors) {
      log.error(error instanceof Error ? error.message : String(error));
    }
    throw new AggregateError(
      result.errors.map(({ error }) => error),
      "deobfuscate failed",
    );
  }

  const filename = "source-deobfuscated.js";
  const output = join(directory, filename);
  await writeFile(output, result.code, "utf8");
  log.success(`Done: ${filename} (${result.code.length}/${source.length} bytes, ${result.rounds} rounds)`);
}
