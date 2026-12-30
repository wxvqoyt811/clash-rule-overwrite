# 🍉 西瓜的脚本 · Bettbox 订阅覆写脚本

> ⚠️ **适配声明：本脚本仅针对 Bettbox 客户端进行适配；其他客户端（FlClash、Clash Verge、mihomo 等）不保证适配，请自行检查设备与内核环境。**

---

## 🧭 快速导航

- [📖 这是什么](#-这是什么)　—— 脚本定位与作用范围
- [✨ 一句话亮点](#-一句话亮点)　—— 7 条核心能力速览
- [🚀 快速开始](#-快速开始)　—— 三步即可用上
- [📋 功能特性](#-功能特性)　—— 模块 / 说明 / 对应开关
- [⚙️ 配置项](#-配置项)　—— 全局常量与 11 个可切换开关
- [🧱 分层结构](#-分层结构)　—— L0～L5 层级与允许依赖
- [🕸️ 层间依赖图](#1层间依赖图)　—— 五层依赖关系全景
- [🧮 L3 服务层邻接表](#2l3-服务层精确邻接表)　—— 每个函数的向下引用
- [✅ 向下依赖校验方法](#3向下依赖校验方法)　—— 5 条应 grep 为空的规则
- [🔀 数据流](#数据流)　—— proxies → 各组件的加工链路
- [📁 文件说明](#文件说明)　—— overwrite.js / README.md
- [🔗 规则集与数据来源](#规则集与数据来源)　—— 5 个上游仓库
- [🙏 特别感谢](#特别感谢)　—— 两块原样保留的第三方实现
- [⚠️ 免责声明](#免责声明)　—— 使用前请自行评估
- [📄 许可](#许可)　—— 引用请保留来源声明

---

## 📖 这是什么

自用的 Bettbox（mihomo 内核）覆写脚本（文件名：`overwrite.js`）：负责**节点清洗、策略组分组、规则与规则集编排、DNS 覆写**，并在客户端内暴露一组可切换的开关。

- 🧩 单文件、零依赖，客户端直接加载
- 📌 保留原始第三方实现并在文中标注来源（见文末「特别感谢」）

---

## ✨ 一句话亮点

- 🧹 **垃圾节点自动剔除**：信息行 / 广告引流 / 失效公告 / 分隔标题 / 占位服务器
- 📊 **倍率自动分组**：从节点名解析 `x2` / `2x` / `2倍`，按倍率拆子组，低倍率优先
- 🌍 **地区自动分组**：按国家/地区关键词与 ISO 码识别并归类，可选开启
- ⚡ **自动选择 + 故障转移**：`url-test` 测速支持倍率上限过滤与候选随机抽样
- 🚫 **广告拦截独立成组**：AD / 程序 AD + 融合规则集前后两轮清洗
- 🌐 **DNS 覆写**：fake-ip + 阿里 CN DNS + Google / Cloudflare 海外 DoH·DoT
- 🎛 **全开关可视化管理**：布尔开关全部映射为 Bettbox「其他功能」自定义按钮，改配置不用改文件

---

## 🚀 快速开始

1. 打开 APP，点击右下角「更多」。
2. 点击「覆写脚本」，再点右下角「➕」。
3. 选择「通过 URL 导入」，粘贴链接：

   ``` https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/overwrite.js` ```

4. 订阅覆写时选择该脚本，应用后生效。
5. 需要开关的功能可在 Bettbox 客户端「其他功能」面板中切换，无需改文件。

> 💡 仅包含 `proxy-providers`、没有 `proxies` 的订阅：脚本会记录告警并跳过分组改写，避免生成悬空引用。

---

# 📚 详细文档（以下为技术细节）

## 📋 功能特性

| 模块 | 说明 | 对应开关 |
|---|---|---|
| 垃圾节点屏蔽 | 过滤信息行 / 广告引流 / 失效公告 / 分隔标题 / 占位服务器 | `过滤信息节点`（默认关） |
| 倍率分组 | 从节点名解析 `x2` / `2x` / `2倍`，按倍率拆子组 | `节点倍率动态分组`（默认开） |
| 地区分组 | 按国家/地区关键词与 ISO 码识别并拆子组 | `地区动态分组`（默认关） |
| 自动选择 | `url-test` 测速，支持**倍率上限过滤**与**候选数量随机抽样** | `⚡ 自动选择` / `自动测速数量限制` |
| 故障转移 | `fallback` 组，可沿用倍率过滤后的节点集合 | `故障转移`（默认关） |
| 广告拦截 | AD / 程序 AD + 融合规则集（domain / ipcidr / residual）前后两轮 | `广告拦截`（默认开） |
| 规则编排 | `manual_direct` 直连 → 规则集分流 → `MATCH` 兜底 | `ENABLE_PROXY_RULESETS` |
| DNS 覆写 | fake-ip + 阿里 CN DNS + Google / Cloudflare 海外 DoH·DoT | `Google DNS` / `Cloudflare DNS` |
| Bettbox 兼容 | 把全部布尔开关映射为客户端「其他功能」自定义按钮 | — |

---

## ⚙️ 配置项

### 1. 全局常量

| 常量 | 作用 |
|---|---|
| `TEST_URL` / `TEST_INTERVAL` / `TEST_TIMEOUT` / `TEST_TOLERANCE` | 测速地址与周期 |
| `AUTO_SELECT_RATIO_FILTER` | 自动选择倍率过滤（`enable` / `maxRatio`） |
| `FALLBACK_USES_RATIO_FILTER` | 故障转移是否沿用倍率过滤结果 |
| `AUTO_SELECT_MAX_NODES_SETTING` | 随机抽样候选节点数量上限 |
| `ENABLE_PROXY_RULESETS` | 是否启用「走代理」类规则集 |
| `MANUAL_DIRECT_RULE_SET` | 手动直连域名规则集（最高优先级，1h 更新） |

### 2. 客户端可切换开关（`ruleOptionsEnable`）

| 开关 | 默认 | 说明 |
|---|---|---|
| `🚀 节点选择` | `true` | 创建 ⚡ 自动选择 组 |
| `故障转移` | `false` | 创建 故障转移 组 |
| `自动测速数量限制` | `false` | 随机抽取指定数量的节点测速（关 = 测全部） |
| `广告拦截` | `true` | 启用广告拦截规则集 |
| `过滤信息节点` | `false` | 过滤信息 / 广告 / 失效 / 分隔行等垃圾节点 |
| `节点倍率动态分组` | `true` | 按倍率拆子组 |
| `倍率分组自动测速` | `true` | 倍率子组使用 `url-test` |
| `地区动态分组` | `false` | 按地区拆子组 |
| `地区分组自动测速` | `false` | 地区子组使用 `url-test` |
| `Google DNS` | `false` | 海外 DNS 使用 Google |
| `Cloudflare DNS` | `true` | 海外 DNS 使用 Cloudflare |

> 两个海外 DNS 开关都关闭时，会告警并回退为 Cloudflare DNS。

---

## 🧱 分层结构

脚本按「单向依赖」组织，只允许依赖本层或更低层：

| 层 | 内容 | 允许依赖 |
|---|---|---|
| L0 配置层 | `TUNABLES` / `NAMING` / `RULE_OPTIONS_DEFAULT` / 保留名 / 手动直连规则集 | — |
| L1 工具层 | `normalizeName` / `extractRatio` / `shuffle` / `dedupeByName` / `testGroup` / `separator` | —（纯函数、无副作用） |
| L2 数据层 | `JUNK_*` / `REGION_RULES` / `RULE_SET_LIST` / `RULESET_IDS` / `DNS_CATALOG` | L0 |
| L3 服务层 | `NodeSanitizer` / `NodeClassifier` / `CandidatePicker` / `GroupBuilder` / `RuleBuilder` / `ProviderBuilder` / `DnsBuilder` | L0–L2 |
| L4 编排层 | `main(config)`：`composeConfig` 是唯一写 `config` 的位置 | L0–L3 |
| L5 适配层 | `syncBettboxAdapter()` + `module.exports` | L0 / L4 |

### 实际依赖图

箭头方向 = **依赖方向**（A → B 表示 A 使用 B）。

### （1）层间依赖图

    ┌──────────────────────────────────────────────────────────────────────────┐
    │ L5 适配层                                                                │
    │   RULE_OPTIONS_DEFAULT ──> ALL_TOGGLE_KEYS ──> syncBettboxAdapter        │
    │                                                     │                    │
    │                                                     └──> Compatible_With_Bettbox
    │   module.exports ──> { main, Compatible_With_Bettbox, ruleOptionsEnable }
    └────────────────────────────────┬─────────────────────────────────────────┘
                                     │ ↓ 只向下
    ┌────────────────────────────────┴─────────────────────────────────────────┐
    │ L4 编排层                                                                │
    │   main(config) ──> composeConfig（唯一写 config 处）──> TUNABLES.network  │
    │        │                                                                 │
    │        └──> createContext ──> resolveSettings ──> ruleOptionsEnable       │
    └───┬────────┬─────────┬──────────┬────────────┬────────────┬──────────────┘
        │        │         │          │            │            │
    ┌───┴────────┴─────────┴──────────┴────────────┴────────────┴──────────────┐
    │ L3 服务层（彼此不横向调用，全部由 main 注入 ctx 串联）                    │
    │   NodeSanitizer   NodeClassifier   CandidatePicker                       │
    │   GroupBuilder    RuleBuilder      ProviderBuilder     DnsBuilder        │
    └────────────────────────────────┬─────────────────────────────────────────┘
                                     │ ↓ 只向下
    ┌────────────────────────────────┴─────────────────────────────────────────┐
    │ L2 数据层   JUNK_PATTERNS / JUNK_SERVERS / REGION_RULES                  │
    │             RULE_SET_LIST / RULESET_IDS / DNS_CATALOG                    │
    │             DEFINED_RULE_SET_NAMES                                       │
    │ L1 工具层   Utils{ normalizeName, extractRatio, pushTo, shuffle,          │
    │                   dedupeByName, testGroup, separator }                   │
    │ L0 配置层   TUNABLES / NAMING / RULE_OPTIONS_DEFAULT /                    │
    │             RESERVED_PROXY_NAMES / MANUAL_DIRECT_RULE_SET                │
    └──────────────────────────────────────────────────────────────────────────┘

    注：ctx.rand / ctx.log / ctx.warn 为运行时注入，不构成静态依赖边；
        L1/L2 内不出现 console，也不读取 ruleOptionsEnable。

### （2）L3 服务层精确邻接表

    L0（无依赖）
      TUNABLES                       → —
      NAMING                         → —
      RULE_OPTIONS_DEFAULT           → —
      RESERVED_PROXY_NAMES           → —
      MANUAL_DIRECT_RULE_SET         → —
      ruleOptionsEnable              → RULE_OPTIONS_DEFAULT（运行时可被客户端回写）

    L1（纯函数，无依赖）
      Utils.normalizeName            → —
      Utils.extractRatio             → —
      Utils.pushTo                   → —
      Utils.shuffle                  → —（随机源由 rand 入参提供）
      Utils.dedupeByName             → —
      Utils.testGroup                → —（只读入参 tunables）
      Utils.separator                → —

    L2（数据）
      JUNK_PATTERNS / JUNK_SERVERS   → —
      REGION_RULES                   → —
      DNS_CATALOG                    → —
      RULESET_IDS                    → NAMING.name(manual)
      RULE_SET_LIST                  → —
      DEFINED_RULE_SET_NAMES         → MANUAL_DIRECT_RULE_SET, RULE_SET_LIST

    L3（服务，每个都只向下）
      resolveSettings(options, tunables) → RULE_OPTIONS_DEFAULT, NAMING
      createContext(config, overrides)   → resolveSettings, TUNABLES
      NodeSanitizer.sanitize             → Utils.normalizeName, Utils.dedupeByName,
                                           JUNK_PATTERNS, JUNK_SERVERS,
                                           RESERVED_PROXY_NAMES, NAMING
      NodeClassifier.classify            → Utils.extractRatio, Utils.pushTo,
                                           Utils.testGroup, REGION_RULES, NAMING
      CandidatePicker.pick               → Utils.extractRatio, Utils.shuffle
      GroupBuilder.build                 → Utils.testGroup, Utils.separator, NAMING
      RuleBuilder.build                  → RULE_SET_LIST, MANUAL_DIRECT_RULE_SET, NAMING
      ProviderBuilder.build              → RULE_SET_LIST, MANUAL_DIRECT_RULE_SET
      DnsBuilder.build                   → DNS_CATALOG, RULESET_IDS,
                                           DEFINED_RULE_SET_NAMES, NAMING

    L4（编排）
      composeConfig(config, parts)       → TUNABLES.network
      main(config, overrides)            → createContext, NodeSanitizer, NodeClassifier,
                                           CandidatePicker, GroupBuilder, RuleBuilder,
                                           ProviderBuilder, DnsBuilder, composeConfig

    L5（适配）
      ALL_TOGGLE_KEYS                    → RULE_OPTIONS_DEFAULT
      syncBettboxAdapter()               → ALL_TOGGLE_KEYS, Compatible_With_Bettbox
      module.exports                     → main, Compatible_With_Bettbox,
                                           ruleOptionsEnable, __internals

### （3）向下依赖校验方法

    合法边：L5 → L4/L0、L4 → L3/L2/L1/L0、L3 → L2/L1/L0、L2 → L0
    违规特征（应全部 grep 为空）：
      1) L1/L2 中出现 console.            → grep -n "console\." 工具/数据段
      2) L1/L2 中读取 ruleOptionsEnable   → 只允许 L4 的 resolveSettings 读取
      3) L3 服务之间互相调用              → 只允许经 main 传参组合
      4) L3 中直接写 config.*             → 只有 composeConfig 可写 config
      5) DNS 中出现 'rule-set:xxx' 字面量 → 只能写 `rule-set:${RULESET_IDS.xxx}`

### 数据流

    config.proxies
      → Sanitizer → Classifier → Picker → GroupBuilder → proxy-groups
                   → RuleBuilder → ProviderBuilder → rule-providers
                   → DnsBuilder → hosts + dns
                   → composeConfig → 最终 config

约束要点：

- `ruleOptionsEnable` 是**唯一**的外部可写输入，进入业务层前被 `resolveSettings()` 冻结为 `settings` 快照；
- 规则集名只允许通过 `RULESET_IDS` 引用，DNS 中出现未定义规则集会告警并移除；
- 随机性走可注入的 `rand`，日志走 `ctx.log` / `ctx.warn`，便于快照测试。

---

## 📁 文件说明

| 文件 | 说明 |
|---|---|
| `overwrite.js` | 覆写脚本主体，放到 Bettbox 的覆写脚本位置使用 |
| `README.md` | 本说明文档 |

---

## 🔗 规则集与数据来源

| 来源 | 用途 |
|---|---|
| [ACL4SSR/ACL4SSR](https://github.com/ACL4SSR/ACL4SSR) | 主要分流规则集（LocalAreaNetwork、BanAD、Google、Steam、Telegram、Netflix、Bilibili、ChinaDomain、ChinaIp 等） |
| [cmliu/ACL4SSR](https://github.com/cmliu/ACL4SSR) | PlayStore、CFnat、AI、Copilot、Claude、Emby、CloudflareCIDR、Adobe、IDM 等 |
| [UlinoyaPed/ShellClash](https://github.com/UlinoyaPed/ShellClash) | `proxy.list` / `direct.list` |
| [wxvqoyt811/clash-rule-overwrite](https://github.com/wxvqoyt811/clash-rule-overwrite) | `manual_direct` 手动直连域名 |
| [IvanSolis1989/Smart-Config-Kit](https://github.com/IvanSolis1989/Smart-Config-Kit) | 广告拦截融合规则集（`scki-fused-010-ad-*` / `scki-fused-016-ad-*`） |

---

## 🙏 特别感谢

本脚本有两块第三方实现**原样保留**，并在此明确标注来源，向原作者致谢：

### 1. 垃圾节点屏蔽规则

`JUNK_PATTERNS` / `JUNK_SERVERS` / `isJunkProxyName` / `isJunkProxy` 的匹配规则来自：

- **H°21 — Concord 内核订阅覆写脚本（垃圾节点屏蔽部分）**
- <https://raw.githubusercontent.com/h962123089-bot/moxing/main/H°21.js>

### 2. 广告拦截融合规则集

`scki-fused-010-ad-*` / `scki-fused-016-ad-*`（`domain.mrs` + `ipcidr.mrs` + `residual.yaml`）来自：

- **Smart-Config-Kit 的 FlClash(mihomo).js**（`MIHOMO_FUSED_RULE_PROVIDERS` / `MIHOMO_FUSED_RULES`）
- <https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/Mihomo内核系/FlClash/FlClash(mihomo).js>

> 注：上述 `FlClash(mihomo).js` 为第三方仓库中的原始文件名，与本文的客户端适配声明无关，故保留原样以保证链接有效。

同时感谢上述「规则集与数据来源」中所有规则集维护者。

---

## ⚠️ 免责声明

- 本项目仅供个人学习与自用，请勿用于商业用途。
- **仅适配 Bettbox，其他客户端不保证适配，请自行检查设备与内核版本。**
- 节点、订阅、规则集均来自第三方，使用前请自行评估合规性与安全性。
- 转载或二次分发请保留本文件的来源声明与「特别感谢」部分。

---

## 📄 许可

未指定开源许可证时，默认保留所有权利；如需引用请注明出处并保留来源声明。
