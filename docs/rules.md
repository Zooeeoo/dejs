# 规则参考

dejs 内置 13 条规则，分为 6 个阶段，按顺序执行。每条规则针对一种特定的混淆变形。

---

## 规则速览

| 规则 ID | 阶段 | 作用 |
|---------|------|------|
| `normalize.strings` | normalize | 清除 parser 附加的字符串元数据 |
| `normalize.function-source` | normalize | 把 `X.toString()` 固化为原始源码文本，保住反篡改指纹 |
| `decode.decrypt-wrappers` | decode | 沿作用域链追踪解密包装函数，展开为直接调用 |
| `decode.known-calls` | decode | 将可静态求值的函数调用替换为计算结果 |
| `decode.runtime-tables` | decode | 在受限子进程中执行可信表工厂，还原已验证的表访问 |
| `decode.object-properties` | decode | 将分散的成员赋值收集回对象字面量 |
| `simplify.constants` | simplify | 静态计算常量表达式 |
| `simplify.conditions` | simplify | 静态求值条件表达式，移除死分支 |
| `inline.object-helpers` | inline | 将工具对象的函数调用和属性引用就地展开 |
| `reconstruct.sequence-switch` | reconstruct | 还原 `while(switch)` 数组序列调度型平坦化 |
| `reconstruct.integer-switch` | reconstruct | 还原 `for (; s !== N;) switch (s)` 整数状态机型平坦化 |
| `cleanup.unused-bindings` | cleanup | 删除无引用的变量和函数声明 |
| `cleanup.property-syntax` | cleanup | 把 `obj["x"]` / `{"x": 1}` 还原为 `obj.x` / `{x: 1}` |

> 6 条默认启用：normalizeStrings、foldDecryptWrappers、foldKnownCalls、foldConstants、foldConditions、inlineObjectHelpers。其余 7 条由 Profile 明确选择。函数源码冻结需要已验证的目标；运行时表执行还需要显式的可信代码开关。

---

## 阶段 1：normalize

不改变语义，仅清理 AST 上的元数据，为后续规则统一输入格式。

### normalize.strings（字符串规范化）

**规则 ID：** `normalize.strings`

**处理的混淆：**

@babel/parser 解析字符串字面量时会将原始书写形式（如 `\x41`、`\u0041`、多余转义）保留在 `node.extra` 元数据中。若不清除，@babel/generator 生成代码时优先使用 `extra.raw`，导致输出仍保留转义形式。

**实现原理：**

匹配所有 `StringLiteral` 节点，检查是否存在 `extra` 属性，存在则删除。删除后 generator 按规范化的 `node.value` 重新生成普通字符串。

**示例：**

```js
// 处理前（AST 上 extra.raw = "\\x48\\x65\\x6c\\x6c\\x6f"）
var a = "\x48\x65\x6c\x6c\x6f";

// 处理后
var a = "Hello";
```

**默认启用：** ✅

---

### normalize.function-source（函数源码冻结）

将已验证的 f.toString() 替换为原始函数文本。要求 source 和节点位置可用，函数绑定稳定、初始化支配调用、函数未逃逸或覆盖 toString；动态作用域和可能修改函数原型的代码不转换。该规则仅供明确需要原始源码指纹的 Profile 使用，不在默认集内。

**默认启用：** ❌

---

## 阶段 2：decode

破解加密逻辑，将密文/间接调用还原为明文/直接调用。

### decode.decrypt-wrappers（解密包装器折叠）

**规则 ID：** `decode.decrypt-wrappers`

**处理的混淆：**

混淆器常通过多层包装函数隐藏真正的解密调用。每层包装对参数做简单变换后转发给下一层，使调用链难以追踪。

```js
function d(s, i) { return String.fromCharCode(s.charCodeAt(0) ^ i); } // 真正的解密函数
function w1(a, b) { return d(a, b + 1); }                             // 一层包装
function w2(x, y) { return w1(x, y * 2); }                            // 又一层包装
w2("A", 2);  // 等价于 d("A", 5)
```

**实现原理：**

1. 通过 `Fingerprint.decryptTargetName` 指定真实解密函数的标识符名称
2. 对每个 `CallExpression`，检查 callee 是否通过作用域链最终解析到该标识符
3. 若未直接命中，沿作用域链逐层追踪包装函数：解析其函数体，若函数体仅包含一个 `return` 语句且返回值为调用表达式，则代入实参继续追踪
4. 追踪深度由 `Fingerprint.decryptWrapperMaxDepth` 控制（默认 20）
5. 追踪到目标后，将原调用替换为对 `decryptTargetName` 的直接调用，参数为代入后的值

**依赖的 Fingerprint 配置：**

| 字段 | 必填 | 说明 |
|------|------|------|
| `decryptTargetName` | 是 | 真实解密函数的标识符名称 |
| `decryptFn` | 否 | 解密函数的具体实现，供后续 `foldKnownCalls` 直接求值 |
| `decryptWrapperMaxDepth` | 否 | 最大追踪层数，默认 20 |

**示例：**

```js
// 处理前（decryptTargetName = "b"）
function _0xabc(a) { return _0xdef(a - 1); }
function _0xdef(a) { return b(a + 0); }
var c = _0xabc(10);

// 处理后
var c = b(9);
```

**默认启用：** ✅（未配置 `decryptTargetName` 时不产生效果）

---

### decode.known-calls（已知调用折叠）

**规则 ID：** `decode.known-calls`

**处理的混淆：**

部分混淆器在运行时动态计算字符串或数值，生成大量无实际逻辑意义的调用表达式，如形如 `_0x1234("0xab")` 的解密调用。

**实现原理：**

1. 对每个 `CallExpression` 调用 `StaticValueService.resolve()` 进行静态求值
2. 若求值成功且 resolver 标记为 `replaceable: true`，并且结果为基本类型（string / number / boolean / null），则将调用表达式替换为对应的字面量
3. 结果为数组或对象的不在此规则处理，避免丢失语义，交由 `mergeObjectProperties` 或 `unflattenSequenceSwitch` 处理

`replaceable` 是安全约束：目前仅 `fingerprint-decrypt` resolver 标记此位，表示该调用是无副作用的纯映射。

**示例：**

```js
// 处理前（fingerprint.decryptFn 可将密文解密为明文）
var a = d("encrypted_a");
var b = d("encrypted_b");

// 处理后
var a = "decrypted_value_a";
var b = "decrypted_value_b";
```

**默认启用：** ✅

---

### decode.runtime-tables（运行时表折叠）

默认不执行输入源码。调用方确认外壳可信、访问器是纯映射、且初始化先于访问后，才设置 fingerprint.runtimeTableExecution 为 "trusted"。runtimeTableNamespace 可指定命名空间；runtimeTableTimeoutMs 为整个工厂和探测过程的期限，范围 1–5000 毫秒，默认 5000。

工厂与探测在同一个有期限的子进程中执行，VM 不注入宿主构造器。子进程和 VM 是资源限制措施，不是执行恶意代码的安全边界。启动、求值、探测或超时失败时保留原代码。

别名按绑定身份和使用位置解析。字符串调用折叠成字面量；引用网格只在封闭的比较及状态分发用途下编号，其他对象用途保留。同一对象跨访问器共享编号。规则保留外壳、别名初始化和数组变异操作，避免批量误删。

实现分为运行时执行、别名分析和规则改写三个模块。

**默认启用：** ❌

---

### decode.object-properties（对象属性合并）

只合并对象声明后连续的独立初始化赋值。对象声明必须是语句列表中的单独声明；遇到其他语句、已有键、__proto__、动态键或不能安全提前求值的表达式时停止。

序列表达式只删除实际已合并的前缀。不会跨过对象读写和调用，也不会合并 fn(o.a=value) 等嵌入式赋值。函数表达式可以延迟解析内部引用，类表达式和调用不提前求值。

**默认启用：** ❌

---

## 阶段 3：simplify

对表达式做纯数学层面的静态计算，消除冗余。

### simplify.constants（常量折叠）

使用共用 evaluateLiteral 求值，规则决定允许替换的一元、算术和位运算节点。逻辑表达式遵循操作数返回值及短路语义，非有限结果保留原表达式，负零保持为 -0 并避免反复折叠。

**默认启用：** ✅

---

### simplify.conditions（条件折叠）

折叠可直接求值的 if 和三元表达式。删除未选分支时保留提升到函数作用域的 var，包括解构绑定。包含块级函数声明时保守放弃，避免改变 Annex B 行为。

**默认启用：** ✅

---

## 阶段 4：inline

将间接引用就地展开为直接表达式。

### inline.object-helpers（工具对象内联）

内联已验证的对象属性和简单返回表达式，兼容稳定的对象别名。初始化必须支配使用位置，对象及别名不得重赋值、写属性、删除属性或发生未分析的逃逸；spread 和无法验证的属性覆盖使规则放弃对象。

函数必须是普通同步函数，返回表达式只引用形参，没有被丢弃的局部声明。实参必须可安全重复读取，保持副作用顺序、对象身份和调用接收者。不能确认时保留调用。

**默认启用：** ✅

---

## 阶段 5：reconstruct

将被混淆器打散的控制流结构还原为平直代码。

### reconstruct.sequence-switch（控制流平坦化还原）

识别稳定的字符串或数字调度数组、从零开始的索引以及 while(true)、while(!![])、for(;;) 分发器。外层须包含 switch 和退出 break，选中的 case 以无标签 continue 结束，或最后一个 case 以 return 结束。

验证数组无变异或逃逸、索引无额外写操作，保持数字与字符串 case 的类型区别。保留每次索引递增，包括最后一次未命中的分发，并保留 return 和不可达 case 中提升的 var。带副作用的条件、非空 for 初始化、块级声明或无法分析的跳转不转换。

**默认启用：** ❌

---

### reconstruct.integer-switch（整数状态机去平坦化）

识别数字初始化的状态变量与 while(state!==exit) 或 for(;state!==exit;) 的单个 switch。沿固定数字转移链展开，拒绝环、条件转移和缺少 break 的 fallthrough。

状态存在额外读取时保留声明和赋值，否则可以删除专用调度状态。保留 return、throw 和不可达 case 中提升的 var。状态在分发器外被修改、for 初始化或更新非空、块级声明或无法分析的跳转不转换。

**默认启用：** ❌

---

## 阶段 6：cleanup

清理前面阶段产生的残留，删除不再需要的声明。

### cleanup.unused-bindings（死绑定清理）

只删除既没有读引用也没有写引用的声明，变量初始化必须可安全丢弃。解构声明和动态作用域中的绑定保留，避免丢失默认值、getter 或迭代行为。

区分可丢弃与可重复求值；不删除未绑定标识符读取、对象强制转换、自定义方法调用或会抛错的调用。仅验证过的字符串字面量内建调用可删除，检测到原型修改时保留。

**默认启用：** ❌

---

### cleanup.property-syntax（属性语法规范化）

**规则 ID：** `cleanup.property-syntax`

**处理的混淆：**

混淆器把属性名一律写成字符串字面量，既是刻意的阅读干扰，也让「同一个属性」在 AST 上呈现出两种互不相干的形态，内联与合并规则需要额外兼容：

```js
Object["create"];            // → Object.create
t["lib"] = {};               // → t.lib = {}
{"extend": function () {}}   // → {extend: function () {}}
```

**实现原理：**

匹配所有**非计算**属性访问与对象成员，若属性名本身就是合法标识符（`/^[A-Za-z_$][A-Za-z0-9_$]*$/`），就把字符串字面量换成同名的 `Identifier`，并清掉 `computed` 标记。覆盖 `MemberExpression`、`ObjectProperty`、`ObjectMethod`、`ClassMethod` 四类节点。

**不处理的情况：**

- 数字键（`arr["0"]`）：换成点号写法无法通过语法检查；
- 含连字符、空格等非标识符字符的键（`obj["data-id"]`）：语义上无法用点号表达；
- 计算属性（`obj[expr]`）：键是表达式而非字面量。

**阶段选择：**

特意放在 `cleanup` 阶段。解码与内联阶段有大量规则用「属性名是不是字符串字面量」做判定，提前改写会让它们失效；放到最后则只影响最终产物的可读性，不干扰分析。

**示例：**

```js
// 处理前
var c = Object["create"](null);
var o = { "ready": "go", "data-id": 7 };

// 处理后
var c = Object.create(null);
var o = { ready: "go", "data-id": 7 };   // 含连字符的键保持原样
```

**默认启用：** ❌

---

## 附：生成输出的字符形态

`generateSource` 默认带 `jsescOption: { minimal: true }`。

`@babel/generator` 走 jsesc 默认配置时会把所有非 ASCII 字符转义成 `\uXXXX` / `\xXX`，于是刚还原出来的中文文案（如 `輕觸按鈕進行驗證`）又被写成 `\u8F15\u89F8…`，与反混淆的可读目标相悖。`minimal` 只转义语法上必须转义的字符，产物保持原文可读。需要通过 `generatorOptions` 覆盖时仍可自行传入。
