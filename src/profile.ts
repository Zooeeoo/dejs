import type { AnalysisProviders } from "./analysis/index.js";
import type { Rule } from "./engine/index.js";

/** 站点提供给规则和分析器的已知事实。 */
export interface Fingerprint {
  decryptTargetName?: string;
  decryptFn?: (...args: (string | number)[]) => string;
  decryptWrapperMaxDepth?: number;
  /**
   * 运行时表工厂所在的命名空间名（如 "Vwtrj"）。
   *
   * 用于 `decode.runtime-tables`：该命名空间下 `NS.prop = function () { ... }()`
   * 形式的可信工厂经 runtimeTableExecution 显式启用后，在有期限的子进程求值。缺省时规则自动
   * 选取顶层工厂语句最多的命名空间。
   */
  runtimeTableNamespace?: string;
  /** Explicit opt-in: factories are trusted, accessors pure, and initialized before use. Not a security sandbox. */
  runtimeTableExecution?: "trusted";
  /** Whole factory/probe execution deadline, 1–5000 ms (default 5000). */
  runtimeTableTimeoutMs?: number;
}

/** 一套可复用的反混淆能力配方。 */
export interface Profile {
  id: string;
  rules: readonly Rule[];
  fingerprint?: Fingerprint;
  providers?: AnalysisProviders;
}

export interface ProfileExtension {
  id: string;
  rules?: readonly Rule[];
  fingerprint?: Fingerprint;
  providers?: AnalysisProviders;
}

export function defineProfile(profile: Profile): Profile {
  return profile;
}

export function extendProfile(base: Profile, extension: ProfileExtension): Profile {
  const rules = new Map<string, Rule>();
  for (const rule of base.rules) rules.set(rule.id, rule);
  for (const rule of extension.rules ?? []) rules.set(rule.id, rule);
  return defineProfile({
    id: extension.id,
    rules: [...rules.values()],
    fingerprint: { ...base.fingerprint, ...extension.fingerprint },
    providers: {
      valueResolvers: [
        ...(extension.providers?.valueResolvers ?? []),
        ...(base.providers?.valueResolvers ?? []),
      ],
    },
  });
}
