import * as t from "@babel/types";
import type { NodePath } from "@babel/traverse";
import type { Fingerprint } from "../profile.js";
import { evaluateLiteral, getMemberName } from "../util.js";

export type StaticPrimitive = string | number | boolean | null;
export type StaticValue = StaticPrimitive | StaticValue[] | { [key: string]: StaticValue };

export interface ValueResolution {
  confident: true;
  value: StaticValue;
  provider: string;
  replaceable: boolean;
}

export interface UnresolvedValue {
  confident: false;
}

export interface ValueResolverResult {
  value: StaticValue;
  /** 是否允许通用折叠规则把原表达式替换为该值。 */
  replaceable?: boolean;
}

export interface ValueResolverContext {
  fingerprint: Fingerprint;
  resolve(path: NodePath): ValueResolution | UnresolvedValue;
}

export interface ValueResolver {
  id: string;
  resolve(path: NodePath, context: ValueResolverContext): ValueResolverResult | null;
}

export interface AnalysisProviders {
  /** 自定义 Provider 优先于内置 Provider 执行。 */
  valueResolvers?: readonly ValueResolver[];
}

function isStaticValue(value: unknown): value is StaticValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isStaticValue);
  if (typeof value !== "object") return false;
  return Object.values(value).every(isStaticValue);
}

function resolvesToTarget(path: NodePath, target: string, seen = new Set<t.Node>()): boolean {
  if (!path.isIdentifier()) return false;
  if (path.node.name === target) return true;
  const binding = path.scope.getBinding(path.node.name);
  if (!binding || seen.has(binding.path.node) || !binding.path.isVariableDeclarator()) return false;
  seen.add(binding.path.node);
  const init = binding.path.get("init");
  return !Array.isArray(init) && !!init.node && resolvesToTarget(init as NodePath, target, seen);
}

const literalResolver: ValueResolver = {
  id: "static.literal-expression",
  resolve(path) {
    const result = evaluateLiteral(path.node);
    return result.confident && isStaticValue(result.value)
      ? { value: result.value }
      : null;
  },
};

const collectionResolver: ValueResolver = {
  id: "static.collection-literal",
  resolve(path, context) {
    if (path.isArrayExpression()) {
      const values: StaticValue[] = [];
      for (const element of path.get("elements")) {
        if (!element.node || element.isSpreadElement()) return null;
        const result = context.resolve(element as NodePath);
        if (!result.confident) return null;
        values.push(result.value);
      }
      return { value: values };
    }

    if (!path.isObjectExpression()) return null;
    const value: { [key: string]: StaticValue } = {};
    for (const property of path.get("properties")) {
      if (!property.isObjectProperty()) return null;
      const key = property.node.computed
        ? property.get("key")
        : null;
      let name: string | null = null;
      if (!property.node.computed && t.isIdentifier(property.node.key)) name = property.node.key.name;
      else if (t.isStringLiteral(property.node.key) || t.isNumericLiteral(property.node.key)) name = String(property.node.key.value);
      else if (key && !Array.isArray(key)) {
        const resolvedKey = context.resolve(key as NodePath);
        if (resolvedKey.confident && (typeof resolvedKey.value === "string" || typeof resolvedKey.value === "number")) {
          name = String(resolvedKey.value);
        }
      }
      if (name === null) return null;
      const propertyValue = property.get("value");
      if (Array.isArray(propertyValue)) return null;
      const resolvedValue = context.resolve(propertyValue as NodePath);
      if (!resolvedValue.confident) return null;
      value[name] = resolvedValue.value;
    }
    return { value };
  },
};

const bindingResolver: ValueResolver = {
  id: "static.constant-binding",
  resolve(path, context) {
    if (!path.isIdentifier()) return null;
    const binding = path.scope.getBinding(path.node.name);
    if (!binding?.constant || !binding.path.isVariableDeclarator()) return null;
    const init = binding.path.get("init");
    if (Array.isArray(init) || !init.node) return null;
    const result = context.resolve(init as NodePath);
    return result.confident ? { value: result.value } : null;
  },
};

const memberResolver: ValueResolver = {
  id: "static.member",
  resolve(path, context) {
    if (!path.isMemberExpression()) return null;
    const name = getMemberName(path.node);
    if (name === null) return null;
    const object = path.get("object");
    if (Array.isArray(object)) return null;
    const result = context.resolve(object as NodePath);
    if (!result.confident) return null;
    if (Array.isArray(result.value) && name === "length") return { value: result.value.length };
    if (!result.value || typeof result.value !== "object" || Array.isArray(result.value)) return null;
    if (!Object.prototype.hasOwnProperty.call(result.value, name)) return null;
    return { value: result.value[name] };
  },
};

const splitResolver: ValueResolver = {
  id: "static.string-split",
  resolve(path, context) {
    if (!path.isCallExpression() || !path.get("callee").isMemberExpression()) return null;
    const callee = path.get("callee") as NodePath<t.MemberExpression>;
    if (getMemberName(callee.node) !== "split" || path.node.arguments.length !== 1) return null;
    const object = callee.get("object");
    const argument = path.get("arguments.0");
    if (Array.isArray(object) || Array.isArray(argument) || argument.isSpreadElement()) return null;
    const source = context.resolve(object as NodePath);
    const separator = context.resolve(argument as NodePath);
    if (!source.confident || typeof source.value !== "string") return null;
    if (!separator.confident || typeof separator.value !== "string") return null;
    return { value: source.value.split(separator.value) };
  },
};

const fingerprintDecryptResolver: ValueResolver = {
  id: "site.fingerprint-decrypt",
  resolve(path, context) {
    const { decryptTargetName, decryptFn } = context.fingerprint;
    if (!decryptTargetName || !decryptFn || !path.isCallExpression() || !path.node.arguments.length) return null;
    const callee = path.get("callee");
    if (Array.isArray(callee) || !resolvesToTarget(callee as NodePath, decryptTargetName)) return null;
    const values: Array<string | number> = [];
    for (const argument of path.get("arguments")) {
      if (argument.isSpreadElement()) return null;
      const result = context.resolve(argument as NodePath);
      if (!result.confident || (typeof result.value !== "string" && typeof result.value !== "number")) return null;
      values.push(result.value);
    }
    try {
      const value = decryptFn(...values);
      return isStaticValue(value) ? { value, replaceable: true } : null;
    } catch {
      return null;
    }
  },
};

const builtInResolvers: readonly ValueResolver[] = [
  literalResolver,
  collectionResolver,
  bindingResolver,
  memberResolver,
  splitResolver,
  fingerprintDecryptResolver,
];

export class StaticValueService {
  private readonly resolving = new Set<t.Node>();
  private readonly resolvers: readonly ValueResolver[];

  constructor(
    private readonly fingerprint: Fingerprint,
    providers: AnalysisProviders = {},
  ) {
    this.resolvers = [...(providers.valueResolvers ?? []), ...builtInResolvers];
  }

  resolve(path: NodePath): ValueResolution | UnresolvedValue {
    if (!path.node || this.resolving.has(path.node)) return { confident: false };
    this.resolving.add(path.node);
    try {
      const context: ValueResolverContext = {
        fingerprint: this.fingerprint,
        resolve: (nextPath) => this.resolve(nextPath),
      };
      for (const resolver of this.resolvers) {
        const result = resolver.resolve(path, context);
        if (!result) continue;
        if (!isStaticValue(result.value)) continue;
        return {
          confident: true,
          value: result.value,
          provider: resolver.id,
          replaceable: result.replaceable ?? false,
        };
      }
      return { confident: false };
    } finally {
      this.resolving.delete(path.node);
    }
  }

  invalidate(): void {
    this.resolving.clear();
  }
}
