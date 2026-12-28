# dejs

JavaScript 反混淆工具库，将混淆后的 JS 代码还原为可读形式。

基于 Babel 对源码做 AST（抽象语法树）解析，在 AST 上反复执行一系列变换规则，最终通过 Babel 重新生成干净代码。

## 核心概念

### 规则（Rule）

规则是最小变换单元，每条规则处理一种特定的混淆变形。dejs 内置 13 条规则，分为 6 个阶段：

```
normalize → decode → simplify → inline → reconstruct → cleanup
```

详见 [规则参考](./docs/rules.md)。

### 流水线（Pipeline）

所有规则按阶段排序后组成一条流水线，以不动点迭代方式运行：每轮按顺序执行全部规则，若本轮有任意规则产生了变更，则启动下一轮，直到无变更或达到轮数上限。

这种多轮迭代的设计保证了规则之间的级联效应——规则 A 的变换可能暴露新的优化机会给规则 B，一次遍历无法覆盖。

### 指纹（Fingerprint）

不同混淆站点有不同的特征参数，最核心的是解密函数的标识符名称和实现。通过 `Fingerprint` 将这些站点特有信息注入引擎，使通用规则能够适配特定目标。

### 配方（Profile）

Profile 是一组规则 + 指纹的预组合，代表某个站点或某类混淆场景的完整反混淆方案。可以基于内置的 `coreProfile` 派生，也可以从零定义。

## 项目结构

```
src/
├── api.ts                  # 公开 API：deobfuscate、deobfuscateFile 等
├── index.ts                # 统一导出入口
├── profile.ts              # Profile / Fingerprint 类型和工厂函数
├── util.ts                 # 工具函数（求值、字面量构造、代码压缩等）
├── analysis/
│   ├── staticValues.ts     # 静态值分析服务，供规则查询表达式结果
│   ├── bindings.ts         # 初始化支配关系、稳定绑定与对象逃逸
│   ├── effects.ts          # 丢弃与重复求值的安全检查
│   ├── controlFlow.ts      # 声明提升和控制流安全检查
│   ├── runtimeTables.ts    # 可信表工厂的受限执行
│   └── runtimeTableAliases.ts # 按绑定和使用位置解析表别名
├── engine/
│   ├── pipeline.ts         # 不动点流水线调度
│   └── rule.ts             # 规则定义 API（defineRule / defineNodeRule）
├── profiles/
│   └── core.ts             # 内置默认 Profile（coreProfile）
└── rules/                  # 内置规则实现
    ├── normalize/          # 阶段 1：标准化
    ├── decode/             # 阶段 2：解密与展开
    ├── simplify/           # 阶段 3：表达式简化
    ├── inline/             # 阶段 4：内联展开
    ├── reconstruct/        # 阶段 5：结构还原
    └── cleanup/            # 阶段 6：清理收尾
playground/
├── logger.js               # 统一日志输出
├── util.js                 # 公共工具：指纹加载、反混淆执行
└── <站点>/
    └── index.js            # 站点规则配置（decryptTargetName + rules）与入口
docs/
├── guide.md                # 使用指南
└── rules.md                # 规则参考
```

## 文档

| 文档 | 内容 |
|------|------|
| [guide.md](./docs/guide.md) | 安装、API 用法、Options 详解、Profile 和 Fingerprint 使用、自定义规则开发 |
| [rules.md](./docs/rules.md) | 全部 13 条规则的详细说明：处理的混淆类型、实现原理、示例 |
