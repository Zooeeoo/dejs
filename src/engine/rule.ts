import traversePkg from "@babel/traverse";
import type { NodePath, TraverseOptions } from "@babel/traverse";
import type * as t from "@babel/types";
import type { AnalysisContext } from "../analysis/index.js";
import type { Fingerprint } from "../profile.js";

const traverse = traversePkg.default || traversePkg;

export const rulePhases = [
  "normalize",
  "decode",
  "simplify",
  "inline",
  "reconstruct",
  "cleanup",
] as const;

export type RulePhase = typeof rulePhases[number];
export type DiagnosticLevel = "info" | "warning";

export interface RuleDiagnosticInput {
  code: string;
  message?: string;
  level?: DiagnosticLevel;
  loc?: t.SourceLocation | null;
}

export interface RuleDiagnostic extends RuleDiagnosticInput {
  rule: string;
  phase: RulePhase;
  round: number;
}

export interface RuleContext {
  ast: t.File;
  fingerprint: Fingerprint;
  analysis: AnalysisContext;
  /**
   * 原始源码文本。
   *
   * 供依赖"源码原文"的规则使用：`Function.prototype.toString()` 返回的是函数在
   * 文件里的原始书写文本，反混淆一旦改写结构就再也取不回来，必须在改写前用
   * 它取值（见 `normalize.function-source`）。未提供时规则自行放弃。
   */
  source?: string;
  report(diagnostic: RuleDiagnosticInput): void;
}

export interface Rule {
  id: string;
  phase: RulePhase;
  /**
   * 是否在本次执行前重建 Babel 作用域快照。
   *
   * 规则链中任何 clone 型改写（例如 foldConditions 用 cloneNode 替换保留
   * 分支）都会让 binding.referencePaths 里残留指向已废弃节点的引用，使
   * “引用是否都在某节点之下”“变量是否还被引用”这类判定失真。声明此选项
   * 的规则会在 apply 之前由流水线统一刷新整棵树的绑定与引用。
   *
   * 成本包含路径缓存清理与全树作用域重建，只给依赖绑定的规则开启。
   */
  requiresFreshScope?: boolean;
  /** 返回本次执行提交的 AST 变换数量。 */
  apply(context: RuleContext): number;
}

export interface ValidCandidate {
  valid: true;
}

export interface InvalidCandidate extends RuleDiagnosticInput {
  valid: false;
}

export type ValidationResult = ValidCandidate | InvalidCandidate;

export interface NodeRuleDefinition<Node extends t.Node, Analysis> {
  id: string;
  phase: RulePhase;
  /** Babel 节点类型或 visitor alias。 */
  nodeTypes: string | readonly string[];
  requiresFreshScope?: boolean;
  analyze(path: NodePath<Node>, context: RuleContext): Analysis | null;
  validate?(analysis: Analysis, path: NodePath<Node>, context: RuleContext): ValidationResult;
  rewrite(analysis: Analysis, path: NodePath<Node>, context: RuleContext): void;
}

export function defineRule(rule: Rule): Rule {
  return rule;
}

/**
 * 创建事务式节点规则：分析和验证阶段不修改 AST，只有验证通过后才执行 rewrite。
 */
export function defineNodeRule<Node extends t.Node, Analysis>(
  definition: NodeRuleDefinition<Node, Analysis>,
): Rule {
  return defineRule({
    id: definition.id,
    phase: definition.phase,
    requiresFreshScope: definition.requiresFreshScope,
    apply(context) {
      let changes = 0;
      const visit = (path: NodePath<Node>) => {
        const analysis = definition.analyze(path, context);
        if (analysis === null) return;
        const validation = definition.validate?.(analysis, path, context) ?? { valid: true };
        if (!validation.valid) {
          const { valid: _valid, ...diagnostic } = validation;
          context.report({ ...diagnostic, loc: diagnostic.loc ?? path.node.loc });
          return;
        }
        path.skip();
        definition.rewrite(analysis, path, context);
        changes++;
      };
      const visitor: TraverseOptions = {};
      for (const nodeType of typeof definition.nodeTypes === "string"
        ? [definition.nodeTypes]
        : definition.nodeTypes) {
        (visitor as Record<string, unknown>)[nodeType] = { exit: visit };
      }
      traverse(context.ast, visitor);
      return changes;
    },
  });
}
