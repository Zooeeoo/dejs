export {
  parseSource,
  generateSource,
  deobfuscate,
  deobfuscateFile,
} from "./api.js";
export type { Options, Result } from "./api.js";

export { defineProfile, extendProfile } from "./profile.js";
export type { Fingerprint, Profile, ProfileExtension } from "./profile.js";

export {
  defineNodeRule,
  defineRule,
  rulePhases,
  runPipeline,
} from "./engine/index.js";
export type {
  DiagnosticLevel,
  InvalidCandidate,
  NodeRuleDefinition,
  PipelineOptions,
  PipelineResult,
  Rule,
  RuleContext,
  RuleDiagnostic,
  RuleDiagnosticInput,
  RuleError,
  RulePhase,
  RuleRun,
  ValidationResult,
  ValidCandidate,
} from "./engine/index.js";

export {
  AnalysisContext,
  StaticValueService,
} from "./analysis/index.js";
export type {
  AnalysisProviders,
  StaticPrimitive,
  StaticValue,
  UnresolvedValue,
  ValueResolution,
  ValueResolver,
  ValueResolverContext,
  ValueResolverResult,
} from "./analysis/index.js";

export { coreProfile } from "./profiles/index.js";
export { coreRules } from "./rules/index.js";
export * from "./rules/index.js";
export { compressJavaScript } from "./util.js";
