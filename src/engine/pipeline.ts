import * as t from "@babel/types";
import traversePkg from "@babel/traverse";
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

const traverse = traversePkg.default || traversePkg;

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
  /** 原始源码文本，透传给需要读取源码原文的规则。 */
  source?: string;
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

/**
 * 重建整棵树的 Babel 作用域快照。
 *
 * 依赖引用集合的规则（如去平坦化、对象属性合并）在 clone 型改写之后
 * 会读到指向已废弃节点的过期引用。crawl 从 Program 作用域整体重扫，
 * 让 binding.path 与 binding.referencePaths 重新对齐当前 AST。
 */
function refreshScopes(ast: t.File): void {
  t.traverseFast(ast, (node) => {
    traverse.cache.path.delete(node);
    traverse.cache.scope.delete(node);
  });
  traverse(ast, {
    Program: {
      enter(path) {
        path.scope.crawl();
        path.stop();
      },
    },
  });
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
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new Error("maxRounds must be a positive integer");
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
  const context: RuleContext = {
    ast,
    fingerprint,
    analysis,
    source: options.source,
    report,
  };

  let changed = false;
  let round = 0;
  let roundChanged = true;
  const failedRules = new Set<string>();
  while (roundChanged && round < maxRounds) {
    round++;
    roundChanged = false;
    for (const rule of rules) {
      if (failedRules.has(rule.id)) continue;
      const snapshot = structuredClone(ast);
      const diagnosticCount = diagnostics.length;
      activeRule = rule;
      activeRound = round;
      try {
        if (rule.requiresFreshScope) refreshScopes(ast);
        const changes = rule.apply(context);
        if (!Number.isInteger(changes) || changes < 0) {
          throw new Error(`rule ${rule.id} returned invalid change count: ${String(changes)}`);
        }
        if (changes === 0 && !t.isNodesEquivalent(ast, snapshot)) {
          throw new Error("rule changed AST structure without reporting a change");
        }
        ruleRuns.push({ rule: rule.id, phase: rule.phase, round, changes });
        if (changes > 0) {
          changed = true;
          roundChanged = true;
          analysis.invalidate();
        }
      } catch (error) {
        for (const key of Object.keys(ast)) delete (ast as unknown as Record<string, unknown>)[key];
        Object.assign(ast, snapshot);
        diagnostics.length = diagnosticCount;
        failedRules.add(rule.id);
        analysis.invalidate();
        refreshScopes(ast);
        const ruleError = { rule: rule.id, error };
        errors.push(ruleError);
        ruleRuns.push({ rule: rule.id, phase: rule.phase, round, changes: 0 });
        options.onError?.(ruleError);
      }
    }
  }

  return { changed, stable: !roundChanged && errors.length === 0, rounds: round, errors, diagnostics, ruleRuns };
}
