# 使用指南

## dejs 是什么

dejs 是一个 JavaScript 反混淆工具。你把一段被混淆的 JS 代码丢进去，它会自动帮你还原成人类可读的代码。

它的工作原理是：先把代码解析成 AST（抽象语法树），然后反复跑一堆变换规则，直到代码不再变化为止。整个过程你只需要调一个函数。

## 安装

```bash
# npm
npm install dejs

# 或者直接从 GitHub 安装
npm install github:Zooeeoo/dejs
```

注意这个库依赖 `@babel/parser`、`@babel/generator`、`@babel/traverse`、`@babel/types`，npm 会自动装好。

## 最简示例

```ts
import { deobfuscate } from "dejs";

const obfuscatedCode = "你的混淆代码";

const result = deobfuscate(obfuscatedCode);

console.log(result.code); // 还原后的代码
```

就一行 `deobfuscate()`，它就是整个引擎的入口。

## 完整 API

### `deobfuscate(source, options?)`

对一段 JS 源码字符串执行反混淆，返回一个 `Result` 对象。

```ts
function deobfuscate(source: string, options?: Options): Result;
```

**参数：**

- `source` — 待反混淆的源码字符串
- `options` — 可选配置，见下文

**返回值 `Result`：**

| 字段 | 类型 | 说明 |
|------|------|------|
| `code` | `string` | 反混淆后生成的 JS 源码，这是你最关心的 |
| `ast` | `t.File` | 反混淆后的 Babel AST，如果你想继续分析 |
| `changed` | `boolean` | 引擎有没有对代码做任何改动 |
| `stable` | `boolean` | 是否无错误且已收敛 |
| `rounds` | `number` | 一共执行了多少轮 |
| `errors` | `RuleError[]` | 执行过程中捕获到的错误 |
| `diagnostics` | `RuleDiagnostic[]` | 规则运行时输出的诊断信息 |
| `ruleRuns` | `RuleRun[]` | 每条规则每轮的运行记录（改了哪些节点等） |

### `deobfuscateFile(input, output, options?)`

读取一个文件、反混淆、写到另一个文件。

```ts
function deobfuscateFile(input: string, output: string, options?: Options): Result;
```

相当于是 `deobfuscate(readFile(input))` + `writeFile(output, result.code)` 的快捷方式。如果输出目录不存在会自动创建。出现规则错误或未收敛时会抛错，并保留已有输出文件。

### `parseSource(source, options?)` 和 `generateSource(ast, options?)`

如果你只需要解析 / 生成，不需要跑反混淆流水线，可以用这两个底层函数：

```ts
function parseSource(source: string, options?: Record<string, unknown>): t.File;
function generateSource(ast: t.File, options?: Record<string, unknown>): string;
```

`deobfuscate` 内部就是 `parseSource → 跑规则 → generateSource`。

## Options 完整说明

`deobfuscate` 和 `deobfuscateFile` 都接受可选的 `Options` 对象：

```ts
interface Options {
  profile?: Profile;           // 使用哪套规则配方
  rules?: readonly Rule[];     // 直接指定规则列表
  fingerprint?: Fingerprint;   // 目标站点的特征信息
  providers?: AnalysisProviders; // 额外的静态分析器
  maxRounds?: number;          // 最多跑几轮（默认 20）
  parserOptions?: Record<string, unknown>;   // 透传给 @babel/parser
  generatorOptions?: Record<string, unknown>; // 透传给 @babel/generator
  onError?: (error: RuleError) => void;       // 错误回调
  onDiagnostic?: (diagnostic: RuleDiagnostic) => void; // 诊断回调
}
```

### maxRounds（最多跑几轮）

必须是正整数，默认 20 轮。大多数情况下代码在 5-10 轮内就稳定了。如果你碰到特别复杂的混淆，可以适当调大。设置为 1 就相当于只跑一遍规则。

### 规则优先级

引擎按这个顺序决定用哪些规则：

1. 如果你传了 `options.rules`，直接用你给的这个列表
2. 如果你传了 `options.profile`，用 profile 里带的规则
3. 都没传，用内置的 `coreProfile` 里的规则（6 条核心规则）

### onError 和 onDiagnostic

如果你需要实时了解引擎内部发生了什么，可以传这两个回调：

```ts
const result = deobfuscate(source, {
  onError: (err) => {
    console.error(`规则 ${err.rule} 出错了:`, err.error);
  },
  onDiagnostic: (diag) => {
    console.log(`[${diag.round}轮][${diag.rule}] ${diag.code}: ${diag.message}`);
  },
});
```

每条规则提交前保留 AST 快照。规则或诊断回调报错时回滚该规则，后续轮次不再执行它，其他规则继续运行。错误汇总在 result.errors 中，stable 为 false。结构改动必须准确计数。

## Profile 是什么

Profile 就是一套"配方"：告诉引擎用哪些规则、给哪些参数。比如：

```ts
import { defineProfile, coreRules } from "dejs";
import { unflattenSequenceSwitch } from "dejs";

const myProfile = defineProfile({
  id: "my-site",
  rules: [
    ...coreRules,           // 先用核心规则
    unflattenSequenceSwitch, // 再额外加一条控制流还原
  ],
});
```

### extendProfile

如果你想在某个已有 profile 的基础上微调，用 `extendProfile`：

```ts
import { extendProfile, coreProfile } from "dejs";

const extended = extendProfile(coreProfile, {
  id: "core-with-fingerprint",
  fingerprint: {
    decryptTargetName: "decrypt",  // 告诉引擎解密函数叫什么
  },
});
```

同一个 `id` 的规则会被覆盖，不同 `id` 的会被追加。

## Fingerprint（站点指纹）

`Fingerprint` 是你告诉引擎的"关于这个混淆站点的已知信息"。目前支持的字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `decryptTargetName` | `string` | 真正的解密函数叫什么，引擎会追踪到这个函数的调用并就地展开 |
| `decryptFn` | `(args) => string` | 解密函数的具体实现，引擎可以直接算出结果 |
| `decryptWrapperMaxDepth` | `number` | 解密包装器的最大追踪层数（默认 20） |
| runtimeTableNamespace | string | 可选的运行时表命名空间 |
| runtimeTableExecution | "trusted" | 确认外壳可信、访问器纯且初始化后使用，才允许执行；默认不执行 |
| runtimeTableTimeoutMs | number | 整个工厂与探测过程的期限，1–5000 毫秒 |

举个具体例子：假设你知道某个混淆站的解密逻辑是 XOR 128，你可以这样做：

```ts
import { deobfuscate } from "dejs";

const result = deobfuscate(source, {
  fingerprint: {
    decryptTargetName: "d",  // 混淆代码里的解密函数叫 "d"
    decryptFn: (chars) => {
      // 你的解密逻辑
      return chars.map(c => typeof c === "number" ? String.fromCharCode(c ^ 128) : c).join("");
    },
  },
});
```

## 自定义规则

如果你需要处理某种特殊的混淆变形，可以自己写规则。有两种方式：

### defineNodeRule（推荐）

适合"找到某种 AST 节点 → 分析 → 替换"这种模式：

```ts
import { defineNodeRule } from "dejs";

const myRule = defineNodeRule({
  id: "my-rule",
  phase: "simplify",            // 规则属于哪个阶段
  nodeTypes: "BinaryExpression", // 要匹配的 AST 节点类型

  // analyze：分析节点，返回替换信息，返回 null 表示不处理
  analyze(path, context) {
    // path 是 Babel NodePath，可以拿到节点信息、父节点、作用域等
    const { node } = path;
    if (node.operator === "+" && ...) {
      return { replacement: ... };
    }
    return null;
  },

  // rewrite：用 analyze 的结果替换节点
  rewrite(analysis, path) {
    path.replaceWith(analysis.replacement);
  },
});
```

`analyze` 阶段**不能修改 AST**，这是为了保证安全。分析通过后，`rewrite` 阶段才会真正替换节点。

你也可以在 `analyze` 中通过 `context` 来访问引擎设施：

- `context.ast` — 整个 AST 树
- `context.fingerprint` — 当前用的指纹信息
- `context.analysis.values.resolve(path)` — 对某个表达式做静态求值
- `context.report(diagnostic)` — 输出诊断信息

### defineRule（高级）

如果 `defineNodeRule` 的模式不能满足你（比如你要对整个 AST 做多次遍历、需要复杂的状态管理），用 `defineRule`：

```ts
import { defineRule } from "dejs";

const myRule = defineRule({
  id: "my-rule",
  phase: "decode",
  apply(context) {
    // 在这里直接操作 AST，做任何你想做的事
    // 返回这次操作改动了几个节点（0 表示没改）
    return changes;
  },
});
```

### 作用域快照（requiresFreshScope）

规则里凡是用到 `binding.referencePaths` 或 `binding.referenced` 做判断的地方，都应该声明这个字段：

```ts
const myRule = defineRule({
  id: "my-rule",
  phase: "reconstruct",
  requiresFreshScope: true,   // 执行前重建 Babel 作用域快照
  apply(context) { ... },
});
```

原因是规则链里任何 clone 型改写都会让引用集合失真：`simplify.conditions` 折叠 `if/else` 时用 `cloneNode` 复制保留分支，代码换了新一代节点，而 `binding.referencePaths` 里指向旧一代节点的引用不会被清掉。此后"这个变量还有没有人引用""这些引用是不是都在某个节点之下"这类判定会静默出错（Babel 的 `Binding.reference()` 只按 NodePath 对象去重，同一行代码的两代节点会各记一次）。

声明之后，流水线先清理当前 AST 节点的路径和作用域缓存，再在 `apply` 之前从 Program 作用域整体重扫一次，让 `binding.path` 与 `binding.referencePaths` 重新对齐当前 AST。代价包含缓存清理与全树作用域重建，所以只给确实依赖引用集合的规则开启。

### 阶段说明

每条规则必须声明自己属于哪个阶段。阶段决定了规则的执行顺序：

| 顺序 | 阶段 | 用途 |
|------|------|------|
| 第 1 | `normalize` | 清理、标准化 AST（比如去掉 parser 留下的脏数据） |
| 第 2 | `decode` | 解密、展开（字符串解密、函数调用折叠） |
| 第 3 | `simplify` | 简化表达式（常量折叠、条件折叠） |
| 第 4 | `inline` | 内联展开（工具函数、对象属性引用替换） |
| 第 5 | `reconstruct` | 还原结构（控制流平坦化还原） |
| 第 6 | `cleanup` | 清理收尾（删除不再用到的变量/函数） |

## 辅助工具

### compressJavaScript(source)

把 JS 代码压缩成紧凑格式。只去掉注释和多余空白，不会改名或做语义级优化：

```ts
import { compressJavaScript } from "dejs";

const minified = compressJavaScript("function  add ( a, b ) {\n  return a + b;\n}");
// → "function add(a,b){return a+b;}"
```

适合在需要把还原后的代码重新拿回浏览器跑之前，先压一下体积。

## 一个完整的使用例

```ts
import {
  deobfuscate,
  defineProfile,
  coreRules,
  unflattenSequenceSwitch,
} from "dejs";

// 1. 定制一个 profile
const profile = defineProfile({
  id: "yuanrenxue",
  rules: [...coreRules, unflattenSequenceSwitch],
  fingerprint: {
    decryptTargetName: "_0x",
  },
});

// 2. 跑反混淆
const result = deobfuscate(sourceCode, {
  profile,
  maxRounds: 15,
  onDiagnostic: (diag) => {
    if (diag.level === "warning") {
      console.warn(diag.message);
    }
  },
});

// 3. 看结果
console.log("跑了几轮:", result.rounds);
console.log("代码变了没:", result.changed);
console.log("有报错吗:", result.errors.length);

// 4. 拿到还原后的代码
fs.writeFileSync("output.js", result.code);
```

## 常见问题

**Q: 为什么还原后的代码还是有点乱？**

A: dejs 不会做变量重命名（minify/uglify 的反向操作）。它的目标是把加密字符串、控制流平坦化等结构还原，让业务逻辑可以读懂。变量名保持原样。

**Q: 碰到新的混淆站不知道怎么配参数？**

A: 先用默认的 `deobfuscate(source)` 跑一遍看效果。如果字符串还是加密的，说明需要配置 `fingerprint.decryptTargetName`。如果控制流是 `while(!![]) switch(...)` 那种，需要加上 `unflattenSequenceSwitch` 规则。

**Q: 跑了很久都没结束？**

A: 默认 20 轮上限，不太可能超时慢。如果觉得慢，调小 `maxRounds`。如果代码在最后几轮还在疯狂变化，可能是有两条规则互相触发死循环——这时你需要自己配规则列表，把其中一条移掉。

## 安全改写的范围

静态绑定必须在使用前初始化。解密目标指向稳定的顶层绑定或未绑定的全局名，同名局部参数不会被当作目标。对象的绑定不变不等于成员不变，分析还检查成员写入、别名和逃逸。

freezeFunctionSource 是可选规则，适用于已确认依赖原始源码指纹的目标。foldRuntimeTables 的子进程和 VM 用于限制资源，不是执行恶意代码的安全边界；显式启用前必须核验输入外壳。
