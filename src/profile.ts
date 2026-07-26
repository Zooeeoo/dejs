import type { AnalysisProviders } from "./analysis/index.js";
import type { Rule } from "./engine/index.js";

/** 站点提供给规则和分析器的已知事实。 */
export interface Fingerprint {
  decryptTargetName?: string;
  decryptFn?: (...args: (string | number)[]) => string;
  decryptWrapperMaxDepth?: number;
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
