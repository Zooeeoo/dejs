import * as t from "@babel/types";
import type { NodePath } from "@babel/traverse";
import type { Fingerprint } from "../profile.js";
import { evaluateLiteral, getMemberName } from "../util.js";

/** 静态原始值：字符串、数字、布尔或 null。 */
export type StaticPrimitive = string | number | boolean | null;

/**
 * 静态值的完整类型。
 *
 * 允许静态值递归地嵌套数组和对象，对象值为原始类型。
 */
export type StaticValue = StaticPrimitive | StaticValue[] | { [key: string]: StaticValue };

/** 成功解析的结果。 */
export interface ValueResolution {
  confident: true;
  value: StaticValue;
  /** 解析该值的 provider id，用于诊断。 */
  provider: string;
  /** 是否允许通用折叠规则把原表达式替换为该值。 */
  replaceable: boolean;
}

/** 解析失败的结果。 */
export interface UnresolvedValue {
  confident: false;
}

/** ValueResolver 返回的解析结果。 */
export interface ValueResolverResult {
  value: StaticValue;
  /** 是否允许通用折叠规则把原表达式替换为该值。 */
  replaceable?: boolean;
}

/** 传递给 ValueResolver 的解析上下文，提供指纹与递归 resolve 能力。 */
export interface ValueResolverContext {
  fingerprint: Fingerprint;
  resolve(path: NodePath): ValueResolution | UnresolvedValue;
}

/**
 * 静态值解析器。
 *
 * 每个 resolver 负责识别一类节点模式并尝试求值，
 * 返回 null 表示该 resolver 无法处理此节点。
 */
export interface ValueResolver {
  id: string;
  resolve(path: NodePath, context: ValueResolverContext): ValueResolverResult | null;
}

/** 分析服务的可插拔 provider 集合。 */
export interface AnalysisProviders {
  /** 自定义 Provider 优先于内置 Provider 执行。 */
  valueResolvers?: readonly ValueResolver[];
}

/**
 * 判断一个值是否为合法的静态值。
 *
 * 递归检查原始类型、数组与普通对象；非有限数字与非对象返回 false。
 *
 * @param value - 待检查的值
 * @returns true 表示该值可作为 StaticValue 使用
 */
function isStaticValue(value: unknown): value is StaticValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isStaticValue);
  if (typeof value !== "object") return false;
  return Object.values(value).every(isStaticValue);
}

/**
 * 判断标识符路径是否最终指向指纹中的解密目标。
 *
 * 沿着常量绑定链向上追溯（如 `a = b; b = decryptTarget`），
 * 遇到非常量绑定、循环引用或非变量声明时停止。
 *
 * @param path - 标识符路径
 * @param target - 解密目标的标识符名
 * @param seen - 已访问节点集合，防止循环
 * @returns true 表示该标识符解析到 target
 */
function resolvesToTarget(path: NodePath, target: string, seen = new Set<t.Node>()): boolean {
  if (!path.isIdentifier()) return false;
  if (path.node.name === target) return true;
  const binding = path.scope.getBinding(path.node.name);
  if (!binding || seen.has(binding.path.node) || !binding.path.isVariableDeclarator()) return false;
  seen.add(binding.path.node);
  const init = binding.path.get("init");
  return !Array.isArray(init) && !!init.node && resolvesToTarget(init as NodePath, target, seen);
}

/**
 * 字面量与纯算术表达式解析器。
 *
 * 委托给 util.evaluateLiteral，支持原始字面量、一元表达式（! + - ~）
 * 二元表达式（算术 / 比较 / 位运算）和逻辑表达式（&& ||）的静态求值。
 * 求值失败或不属于 StaticValue 时返回 null，交由后续 resolver 处理。
 *
 * 这是 resolver 链的兜底基线：凡是能直接由节点结构算出的值都由此给出，
 * 其余 resolver 通常在此基础上递归组合（如 bindingResolver 追溯到
 * 初始化表达式后，会再回到链头继续解析）。
 */
const literalResolver: ValueResolver = {
  id: "static.literal-expression",
  resolve(path) {
    const result = evaluateLiteral(path.node);
    return result.confident && isStaticValue(result.value)
      ? { value: result.value }
      : null;
  },
};

/**
 * 数组 / 对象字面量解析器。
 *
 * 将 ArrayExpression 和 ObjectExpression 视为聚合值，递归调用
 * context.resolve 解析每个元素或属性值，全部成功时才返回聚合结果。
 * 任一子节点不可解析、出现 spread 元素或非 ObjectProperty（如方法、
 * getter）时直接返回 null，避免产生不完整的值。
 *
 * 对象的 key 支持三种确定方式：
 * - 非计算的 Identifier（`{a: 1}`）
 * - StringLiteral / NumericLiteral（`{"a": 1}` / `{0: "x"}`）
 * - 计算且可静态求值的 key（`{["a"]: 1}`）
 *
 * 注意：返回的对象 / 数组不标记 replaceable，意味着通用折叠规则不会
 * 直接用字面量替换原表达式，需要专门规则（如 mergeObjectProperties）
 * 配合处理。
 */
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

/**
 * 常量绑定解析器。
 *
 * 当一个标识符被引用时，尝试沿着它的变量绑定追溯到初始值，
 * 再委托整个 resolver 链对初始值做静态求值。典型场景：
 * `const x = "hello"; foo(x)` 中的 `x` 解析为 `"hello"`。
 *
 * 处理步骤：
 * 1. 通过 Babel 作用域 getBinding 找到标识符的声明位置。
 * 2. 校验 `binding.constant`：Babel 判定该变量从未被重新赋值
 *    （`let` 只要没 reassign 也算 constant，`var` 同理）。
 * 3. 校验声明为 VariableDeclarator，排除函数形参、import、
 *    函数声明等无 init 字段的绑定。
 * 4. 取 init 表达式递归调用 context.resolve。
 *
 * 解析中间变量是反混淆的关键能力：混淆代码常把字面量先存入变量
 * 再使用，没有此 resolver 下游的 memberResolver、splitResolver、
 * fingerprintDecryptResolver 等都会因为找不到实际值而失效。
 *
 * 递归保护由外层 StaticValueService 的 resolving Set 保证：
 * 循环引用（`const a = b; const b = a;`）在第二次进入时被拦截。
 */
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

/**
 * 静态成员访问解析器。
 *
 * 解析 `obj.prop` / `obj["prop"]` / `arr.length` 这类表达式。
 * 属性名必须可静态确定（通过 getMemberName），对象部分通过
 * context.resolve 递归求值；拿到对象值后根据类型分两条路径：
 *
 * - 数组 + `length`：返回数组长度，专门支持 `list.length`。
 * - 普通对象：用 hasOwnProperty 严格检查自身属性（不走原型链），
 *   避免误把 `obj.toString` 这类原型方法当成静态值。
 *
 * 对象部分不可解析、属性名不可静态确定、或不属于上述两种情况时
 * 返回 null。通过递归可处理嵌套访问 `a.b.c.d`：最外层 memberResolver
 * 拿到 `a.b.c` 作为 object，再次进入 resolver 链层层回溯取属性。
 *
 * 与 bindingResolver 配合后可解 `const cfg = {url: "x"}; cfg.url`
 * 这类混淆代码常见的“对象变量 + 成员访问”组合模式。
 */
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

/**
 * 字符串 split 调用解析器。
 *
 * 识别 `"a,b,c".split(",")` 这类形如 `str.split(sep)` 的 CallExpression，
 * 静态求值为字符串数组。典型用于还原混淆代码中把字符串切成列表
 * 再通过下标取值的写法（如控制流平坦化的调度表）。
 *
 * 匹配条件：
 * - CallExpression 且 callee 是 MemberExpression。
 * - 方法名为 "split"，且恰好一个参数（不处理 limit、spread）。
 * - object 与参数都能静态求值为 string。
 *
 * 返回的数组结果不标记 replaceable：split 的副作用语义不能简单用
 * 字面量替换原调用，需由专门规则（如 unflattenSequenceSwitch）
 * 在后续阶段配合使用。
 */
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

/**
 * 站点指纹解密解析器。
 *
 * 当调用目标匹配 fingerprint.decryptTargetName 时，收集所有实参并
 * 用 fingerprint.decryptFn 实际执行解密，结果标记为 replaceable，
 * 这也是唯一允许通用折叠规则（foldKnownCalls）替换原调用的 resolver。
 *
 * 处理流程：
 * 1. 从指纹读取 decryptTargetName / decryptFn，任一缺失或当前节点
 *    不是带参的 CallExpression 时直接放弃。
 * 2. 用 resolvesToTarget 沿常量绑定链追溯 callee：`a = decrypt; a()`
 *    这类间接调用也能命中，不必是字面量的 decrypt 名。
 * 3. 逐个解析实参，只接受 string / number；出现 spread 或不可解析
 *    的实参则放弃，避免向 decryptFn 传入 undefined。
 * 4. 用 try/catch 包裹 decryptFn 调用：站点解密函数可能有副作用
 *    或对入参格式敏感，任何异常都视为该节点不可静态求值。
 * 5. 解密结果经 isStaticValue 校验后返回，replaceable: true。
 *
 * 典型场景：混淆代码把字符串表用站点自定义算法加密，调用
 * `_0x1234(0x5)` 取字符串；指纹提供解密函数后，此 resolver 把
 * 调用折叠为明文字面量，后续规则才能继续展开。
 */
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

/** 内置 resolver 列表，按声明顺序执行。 */
const builtInResolvers: readonly ValueResolver[] = [
  literalResolver,
  collectionResolver,
  bindingResolver,
  memberResolver,
  splitResolver,
  fingerprintDecryptResolver,
];

/**
 * 静态值解析服务。
 *
 * 对外暴露的统一解析入口，管理一组 ValueResolver 并按顺序尝试。
 * 核心职责：
 * - 调度 resolver：自定义 provider 优先于内置，按列表顺序首个命中胜出。
 * - 递归保护：resolving Set 记录正在解析的节点，重复进入即判定
 *   为不可解析，避免 `const a = b; const b = a;` 这类循环引用
 *   导致无限递归。
 * - 失效缓存：AST 被规则改写后调用 invalidate 清空状态，下一轮重新解析。
 *
 * resolver 链的组合能力依赖此类的递归调度：每个 resolver 可以通过
 * context.resolve 触发整条链重新尝试，从而把 “binding → collection →
 * member” 这样的多层结构逐步展开。
 */
export class StaticValueService {
  private readonly resolving = new Set<t.Node>();
  private readonly resolvers: readonly ValueResolver[];

  /**
   * @param fingerprint - 站点指纹，透传给各 resolver
   * @param providers - 自定义 provider 集合，valueResolvers 会拼接到内置列表之前，优先执行
   */
  constructor(
    private readonly fingerprint: Fingerprint,
    providers: AnalysisProviders = {},
  ) {
    this.resolvers = [...(providers.valueResolvers ?? []), ...builtInResolvers];
  }

  /**
   * 解析一个 NodePath 的静态值。
   *
   * 执行流程：
   * 1. 节点为空或已在 resolving 集合中 → 直接返回不可解析，中断递归。
   * 2. 构造 ValueResolverContext，把 this.resolve 绑定到 context.resolve，
   *    让每个 resolver 能触发链式递归。
   * 3. 按顺序调用各 resolver：返回 null / 非 StaticValue 的跳过，
   *    首个返回合法值的结果胜出，补全 provider / replaceable 后返回。
   * 4. 所有 resolver 都未命中 → 返回 UnresolvedValue。
   *
   * resolving 集合在 finally 中移除，保证同节点的后续解析不会被误判为递归。
   *
   * @param path - 待解析的节点路径
   * @returns 成功返回 ValueResolution，失败返回 UnresolvedValue
   */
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

  /**
   * 清空解析中节点集合。
   *
   * 流水线在每轮规则改写 AST 后调用此方法，让后续解析不携带旧的
   * resolving 状态（虽然当前 Set 只做递归保护不做结果缓存，
   * 但保持语义清晰：一轮改写后所有旧状态被视为失效）。
   */
  invalidate(): void {
    this.resolving.clear();
  }
}
