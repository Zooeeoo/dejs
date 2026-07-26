# 规则参考

dejs 内置 9 条规则，分为 6 个阶段，按顺序执行。每条规则针对一种特定的混淆变形。

---

## 规则速览

| 规则 ID | 阶段 | 作用 |
|---------|------|------|
| `normalize.strings` | normalize | 清除 parser 附加的字符串元数据 |
| `decode.decrypt-wrappers` | decode | 沿作用域链追踪解密包装函数，展开为直接调用 |
| `decode.known-calls` | decode | 将可静态求值的函数调用替换为计算结果 |
| `decode.object-properties` | decode | 将分散的成员赋值收集回对象字面量 |
| `simplify.constants` | simplify | 静态计算常量表达式 |
| `simplify.conditions` | simplify | 静态求值条件表达式，移除死分支 |
| `inline.object-helpers` | inline | 将工具对象的函数调用和属性引用就地展开 |
| `reconstruct.sequence-switch` | reconstruct | 还原 `while(switch)` 控制流平坦化 |
| `cleanup.unused-bindings` | cleanup | 删除无引用的变量和函数声明 |

> 其中 6 条默认启用（`coreRules`）：`normalizeStrings`、`foldDecryptWrappers`、`foldKnownCalls`、`foldConstants`、`foldConditions`、`inlineObjectHelpers`。另外 3 条需手动加入规则列表：`mergeObjectProperties`（即 `decode.object-properties`）、`unflattenSequenceSwitch`、`pruneUnusedBindings`。这三条未命中特定混淆模式时代价较高，故默认不开启。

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

### decode.object-properties（对象属性合并）

**规则 ID：** `decode.object-properties`

**处理的混淆：**

混淆器将对象属性拆分为声明和分散赋值，隐藏对象结构：

```js
var _0x = {};
_0x.a = function() { ... };
_0x.b = 123;
_0x.c = "hello";
```

**实现原理：**

1. 查找初始化为对象表达式（如 `{}` 或已有属性的字面量）的变量声明
2. 扫描该变量绑定的所有引用路径，找出形如 `obj.prop = value` 或 `obj["prop"] = value` 的成员赋值
3. 将收集到的属性追加入原对象字面量
4. 删除原赋值语句，包括处理逗号表达式中的内联赋值

**约束：**

- 仅处理静态属性名（标识符或字符串字面量），不处理 `obj[expr] = value` 动态键
- 仅处理简单赋值运算符 `=`，不处理 `+=` 等复合赋值

**示例：**

```js
// 处理前
var a = { x: 1 };
a.y = 2;
a.z = function() { return 3; };

// 处理后
var a = { x: 1, y: 2, z: function() { return 3; } };
```

**默认启用：** ❌

---

## 阶段 3：simplify

对表达式做纯数学层面的静态计算，消除冗余。

### simplify.constants（常量折叠）

**规则 ID：** `simplify.constants`

**处理的混淆：**

混淆代码中充斥大量可静态计算的冗余表达式，如 `1 + 2`、`!![]`、`"a" + "b"`，用于增加阅读难度。

**实现原理：**

1. 匹配 `BinaryExpression` 和 `UnaryExpression` 节点
2. 分别对左右操作数调用 `evaluateLiteral` 做递归静态求值
3. 求值成功则计算最终结果，生成对应字面量替换原节点

**支持的运算符：**

| 类别 | 运算符 |
|------|--------|
| 算术 | `+` `-` `*` `/` `%` |
| 位运算 | `<<` `>>` `>>>` `\|` `&` `^` |
| 一元 | `+` `-` `~` `!` |

**不处理的情况：**

- 比较运算符（`===`、`<` 等）：结果留给 `foldConditions` 在条件位置消费
- 结果为非有限数字（如 `1/0`）：避免生成 `Infinity` 字面量
- 操作数含变量：无法静态求值

**示例：**

```js
// 处理前
var a = 1 + 2 * 3;
var b = !!"hello";
var c = "aa" + "bb";
var d = 4 | 2;

// 处理后
var a = 7;
var b = true;
var c = "aabb";
var d = 6;
```

**默认启用：** ✅

---

### simplify.conditions（条件折叠）

**规则 ID：** `simplify.conditions`

**处理的混淆：**

混淆代码中充满基于常量测试的分支结构，如 `if (true) { ... } else { ... }`、`!![] ? a : b`，仅有一个分支可达。

**实现原理：**

1. 匹配 `IfStatement` 和 `ConditionalExpression` 节点
2. 对 `test` 部分调用 `evaluateLiteral` 做静态求值
3. 结果为真则保留 `consequent` 分支，为假则保留 `alternate` 分支
4. 对于 `IfStatement`，若结果为假且无 `alternate`，整条语句移除

保留分支使用 `cloneNode` 深拷贝后替换原节点，避免节点共享导致后续遍历重复处理。

**示例：**

```js
// 处理前
if (true) {
  doA();
} else {
  doB();
}
var x = !![] ? 1 : 2;

// 处理后
doA();
var x = 1;
```

**默认启用：** ✅

---

## 阶段 4：inline

将间接引用就地展开为直接表达式。

### inline.object-helpers（工具对象内联）

**规则 ID：** `inline.object-helpers`

**处理的混淆：**

混淆器将工具函数和常量集中放入对象，通过成员访问间接调用：

```js
var _0x = {
  add: function(a, b) { return a + b; },
  VERSION: "1.0",
};
var c = _0x.add(1, 2);
```

**实现原理：**

1. 扫描所有变量声明，收集初始值为对象字面量的绑定，并提取每个属性的值：
   - 函数属性：记录参数列表和 return 表达式（函数体必须仅含一条 return）
   - 字面量属性：记录值
2. 遍历代码中对这些对象属性的成员调用（`obj.method(args)`）和成员访问（`obj.prop`）
3. 对调用：验证参数数量匹配，且多引用参数对应的实参为纯表达式，然后代入替换
4. 对访问：检查不为写目标（赋值左值、自增自减操作数、for-in/for-of 循环变量），直接替换为字面量

**可内联的函数条件：**

- 函数体仅有一条 `return` 语句（允许前置 `"use strict"` 和内部函数声明）
- 返回值中使用了所有形参
- 返回值表达式类型受限（字面量、标识符、一元/二元/逻辑运算、调用、成员访问）
- 多引用参数的实参无副作用（`isPureExpression` 检查）

**示例：**

```js
// 处理前
var _0x = {
  add: function(a, b) { return a + b; },
  max: function(a, b) { return a > b ? a : b; },
  KEY: "abc",
};
var r1 = _0x.add(x, y);
var r2 = _0x.add(_0x.max(a, b), 1);
var k = _0x.KEY;

// 处理后
var r1 = x + y;
var r2 = (a > b ? a : b) + 1;
var k = "abc";
```

**默认启用：** ✅

---

## 阶段 5：reconstruct

将被混淆器打散的控制流结构还原为平直代码。

### reconstruct.sequence-switch（控制流平坦化还原）

**规则 ID：** `reconstruct.sequence-switch`

**处理的混淆：**

控制流平坦化（Control Flow Flattening）将原始执行顺序编码为数组，外包 `while(true)` + `switch` 结构，通过数组索引驱动执行流：

```js
var _0x = ["2", "0", "1"];  // 执行序列：先 case "2"，再 case "0"，再 case "1"
var _0y = 0;
while (!![]) {
  switch (_0x[_0y++]) {
    case "0": doA(); continue;
    case "1": doB(); continue;
    case "2": doC(); continue;
  }
  break;
}
```

实际执行等价于 `doC(); doA(); doB();`。

**实现原理：**

1. 通过 `StaticValueService` 识别执行序列数组（字符串数组）
2. 定位 `while` / `for` 中符合模式的 switch 结构：判别式为 `arr[i++]` 形式的成员表达式，计数器初始化为 0
3. 按序列数组的顺序，依次取出每个 case 的 consequent
4. 验证每个 case 末尾为 `continue`（最后一个允许 `return`），且中间不含 `break`/`continue`
5. 将平直拼接后的语句块替换原 while/for + switch 整体
6. 若序列数组仅在此 switch 中使用，一并删除

**触发条件（需全部满足）：**

- while 或 for 循环体内有一个 switch
- switch 判别式为 `arr[index++]` 形式（成员表达式，computed，标识符对象，UpdateExpression `++` 属性）
- 计数变量初始化为 `0`
- 序列数组中每个元素在 switch case 中都有对应分支
- 每个 case 末尾为 `continue`（最后一个可为 `return`）
- 序列数组元素无重复

**前置依赖：**

- 若序列数组由字符串拼接或 split 生成，需 `StaticValueService` 的 collection resolver 识别
- 若 case 值为加密字符串，需 `decode.known-calls` 先行解密

**示例：**

```js
// 处理前
var _0x = ["2", "0", "1"];
var _0y = 0;
while (!![]) {
  switch (_0x[_0y++]) {
    case "0":
      x = x + 1;
      continue;
    case "1":
      return x;
    case "2":
      x = 0;
      continue;
  }
  break;
}

// 处理后
x = 0;
x = x + 1;
return x;
```

**默认启用：** ❌

---

## 阶段 6：cleanup

清理前面阶段产生的残留，删除不再需要的声明。

### cleanup.unused-bindings（死绑定清理）

**规则 ID：** `cleanup.unused-bindings`

**处理的混淆：**

经过前序规则处理后，遗留大量无引用的变量和函数声明。例如工具对象内联后原对象变量不再被引用，控制流还原后 while 计数器无人使用。

**实现原理：**

1. 遍历每个作用域（Program、Function、Block），收集 `referenced` 为 `false` 的绑定
2. 对函数声明：直接删除
3. 对变量声明：仅当初始化表达式无副作用（经 `isPureExpression` 检查）时才删除
4. 删除后重新爬取作用域，级联清理因本次删除而变为无引用的绑定，直到无新目标

**不删除的情况：**

- 被引用或可能被引用的绑定
- 初始化表达式有副作用（如函数调用），删除会改变程序行为

**示例：**

```js
// 处理前（inline.object-helpers 已内联 _0x 的全部引用）
var _0x = {
  a: function(x) { return x + 1; },
  b: "hello",
};
var c = 1 + 2;
doSomething();

// 处理后
doSomething();
```

**默认启用：** ❌
