import type * as t from "@babel/types";
import { AnalysisContext, type AnalysisProviders } from "../analysis/index.js";
import type { Fingerprint } from "../profile.js";
import {
  rulePhases,
  type Rule,
  type RuleContext,
  type RuleDiagnostic,
  type RuleDiagnosticInput,
  type RulePhase,
} from "./rule.js";

export interface RuleError {
  rule: string;
  error: unknown;
}

export interface RuleRun {
  rule: string;
  phase: RulePhase;
  round: number;
  changes: number;
}

export interface PipelineOptions {
  rules: readonly Rule[];
  fingerprint?: Fingerprint;
  providers?: AnalysisProviders;
  maxRounds?: number;
  onError?: (error: RuleError) => void;
  onDiagnostic?: (diagnostic: RuleDiagnostic) => void;
}

export interface PipelineResult {
  changed: boolean;
  stable: boolean;
  rounds: number;
  errors: RuleError[];
  diagnostics: RuleDiagnostic[];
  ruleRuns: RuleRun[];
}

function scheduleRules(rules: readonly Rule[]): Rule[] {
  const ids = new Set<string>();
  for (const rule of rules) {
    if (ids.has(rule.id)) throw new Error(`duplicate rule id: ${rule.id}`);
    ids.add(rule.id);
  }
  const phaseOrder = new Map(rulePhases.map((phase, index) => [phase, index]));
  return rules
    .map((rule, index) => ({ rule, index }))
    .sort((left, right) =>
      (phaseOrder.get(left.rule.phase) ?? 0) - (phaseOrder.get(right.rule.phase) ?? 0) ||
      left.index - right.index,
    )
    .map(({ rule }) => rule);
}

export function runPipeline(ast: t.File, options: PipelineOptions): PipelineResult {
  const rules = scheduleRules(options.rules);
  const maxRounds = options.maxRounds ?? 20;
  const errors: RuleError[] = [];
  const diagnostics: RuleDiagnostic[] = [];
  const ruleRuns: RuleRun[] = [];
  const fingerprint = options.fingerprint ?? {};
  const analysis = new AnalysisContext(fingerprint, options.providers);
  let activeRule: Rule | null = null;
  let activeRound = 0;
  const report = (input: RuleDiagnosticInput) => {
    if (!activeRule) return;
    const diagnostic: RuleDiagnostic = {
      ...input,
      level: input.level ?? "info",
      rule: activeRule.id,
      phase: activeRule.phase,
      round: activeRound,
    };
    diagnostics.push(diagnostic);
    options.onDiagnostic?.(diagnostic);
  };
  const context: RuleContext = { ast, fingerprint, analysis, report };

  let changed = false;
  let round = 0;
  let roundChanged = true;
  while (roundChanged && round < maxRounds) {
    round++;
    roundChanged = false;
    for (const rule of rules) {
      activeRule = rule;
      activeRound = round;
      try {
        const changes = rule.apply(context);
        if (!Number.isInteger(changes) || changes < 0) {
          throw new Error(`rule ${rule.id} returned invalid change count: ${String(changes)}`);
        }
        ruleRuns.push({ rule: rule.id, phase: rule.phase, round, changes });
        if (changes > 0) {
          changed = true;
          roundChanged = true;
          analysis.invalidate();
        }
      } catch (error) {
        const ruleError = { rule: rule.id, error };
        errors.push(ruleError);
        ruleRuns.push({ rule: rule.id, phase: rule.phase, round, changes: 0 });
        options.onError?.(ruleError);
      }
    }
  }

  return { changed, stable: !roundChanged, rounds: round, errors, diagnostics, ruleRuns };
}
