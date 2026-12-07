/**
 * 代理分流覆写脚本（动态主组名 + 订阅规则集分类 + 广告拦截 + 漏网之鱼 + 倍率分组 + 无标识默认一倍组）
 *
 * 组顺序：主策略组 -> 自动选择 -> 节点倍率(总览组) -> 漏网之鱼 -> 广告拦截
 *         -> 故障转移(可选) -> 倍率子组(最末尾，含无标识默认一倍组，按倍率从低到高排序)
 *
 * 倍率排序：无标识默认一倍组视作 1.0 倍率，与「倍率 x0.x / x1 / x2 ...」统一按数值从低到高排序，
 *           不再固定落在末尾。
 *
 * 测速：自动选择 / 故障转移 / 各倍率子组 / 无标识默认一倍组 统一使用顶部
 *       TEST_URL + TEST_INTERVAL + TEST_TIMEOUT，改一处即可让所有自动测速组同步生效。
 *       倍率子组与无标识默认一倍组均为 url-test，会在该组内的节点中自动测速择优
 *       （总览组仍是手选入口）。
 *
 * 规则来源：全部来自「六扇门订阅」YAML 的 rule-providers，按分类集中管理：
 *   广告拦截[]  -> 广告拦截组（默认 REJECT，可手切 DIRECT）
 *   直连[]      -> DIRECT
 *   代理[]      -> 主策略组（走节点）
 * 末尾 GEOIP,CN,DIRECT 兜底，MATCH -> 漏网之鱼
 *
 * 规则集仓库：
 *   ACL4SSR 系（直连/媒体/平台/AI 等）  : wxvqoyt811/ACL4SSR1（master 分支）
 *   cmliu 系（Play 商店/CFnat/AI 补充等）: cmliu/ACL4SSR（main 分支）
 *   广告拦截主库                        : REIJI007/AdBlock_Rule_For_Clash
 *   ShellClash 补充列表                 : UlinoyaPed/ShellClash（dev 分支）
 *
 * ===== 已停用的规则集 =====
 *   chinadomain_37（ACL4SSR1 ChinaDomain.list）
 *   原因：该列表内含 googleapis.cn / google Play 相关域名，而「直连类」规则排在「代理类」之前，
 *         会把 Play 商店下载流量强制走 DIRECT，导致无法下载/更新应用。
 *   处理：整块 provider 已注释（RULE-SET 行自动不再生成）；Play 域名已在最前面单独走代理。
 *   如需恢复：取消 DIRECT 分类里 chinadomain_37 的注释即可。
 *
 * ===== 规则集类型速查 =====
 * behavior（规则内容行为）：
 *   classical : 域名/IP/关键字混合规则，最通用，适合 ACL4SSR 全量列表
 *   ipcidr    : 只允许 IP-CIDR 规则，纯 IP 段列表，匹配开销最小
 *   domain    : 只允许纯域名规则（本配置未使用）
 * format（文件格式）：
 *   yaml : 明文 YAML 列表，可读性好，Clash/mihomo 都支持（默认）
 *   text : 明文逐行文本，一行一条规则，体积小
 *   mrs  : mihomo 私有二进制格式，加载最快、体积最小，仅 mihomo 内核支持
 * 若某条规则集换个格式，需要同步改 url 里对应文件的扩展名。
 */

const Compatible_With_Bettbox = { ruleOptionsEnable: true };

// 原始主组名关键字（Unicode 转义，避免源码中出现明文标记）
const ORIGIN_GROUP_KEYWORD = '\u826f\u5fc3\u4e91';

// 替换后的通用主组名
const FALLBACK_GROUP_NAME = '代理';

// 广告拦截组名
const ADBLOCK_GROUP_NAME = '广告拦截';

// 漏网之鱼组名
const FINAL_GROUP_NAME = '漏网之鱼';

// 倍率总览组名称
const RATIO_GROUP_NAME = '节点倍率';

// 无标识默认一倍组名称（不含倍率标识 x/X/×/*/倍 的节点归入此组，按 1.0 倍率参与排序）
const NO_RATIO_GROUP_NAME = '无标识 x1';

// 自动选择的倍率上限（默认 2，可改为 4 / 5 / 6 等）
const AUTO_SELECT_MAX_RATIO = 2;

// ===== 统一测速配置（只改这里，所有自动测速的组一起生效）=====
// 测速间隔（秒）：3600=1h / 7200=2h / 21600=6h / 86400=24h
const TEST_INTERVAL = 7200;

// 测速地址：自动选择 / 故障转移 / 各倍率子组 / 无标识默认一倍组 共用这一条
const TEST_URL = 'http://www.gstatic.com/generate_204';

// 单次测速超时（毫秒）：2000=2s / 3000=3s / 5000=5s（mihomo 默认值）/ 10000=10s
// 超时的节点按「不可用」处理，避免一个慢节点把整轮测速拖很久
const TEST_TIMEOUT = 2000;

const ruleOptionsEnable = {
  自动选择: true,
  故障转移: false,
  过滤信息节点: false, // true=移除订阅信息节点；false=保留
  广告拦截: true, // true=启用广告拦截组与广告规则；false=全部不生成
  节点倍率: true, // true=启用倍率分组
  自动选择倍率过滤: true, // true=超过 AUTO_SELECT_MAX_RATIO 的节点不进自动选择
};

// 订阅里的「剩余流量 / 套餐到期」等信息节点，匹配到即视为信息节点
const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

/**
 * 从节点名称中提取倍率。
 * 支持：x0.1 / X1.0 / ×0.1 / *0.1 / 0.1x / 1.0X / 0.1倍 / -0.3 倍（全角数字亦可）
 * 匹配失败返回 null。
 */
function extractRatio(name) {
  if (typeof name !== 'string') return null;

  // 全角数字、全角小数点统一成半角，提升兼容性
  const normalized = name
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');

  // 前置倍率：x/X/×/*/Ｘ/ｘ 后跟数字
  let m = normalized.match(/(?:[xX×*Ｘｘ])\s*(\d+(?:\.\d+)?)/);
  if (m) return m[1];

  // 后置倍率（符号）：数字后跟 x/X/×/*/Ｘ/ｘ
  m = normalized.match(/(\d+(?:\.\d+)?)\s*[xX×*Ｘｘ]/);
  if (m) return m[1];

  // 后置倍率（中文「倍」）：忽略数字前的负号/分隔符
  m = normalized.match(/(\d+(?:\.\d+)?)\s*倍/);
  if (m) return m[1];

  return null;
}

/**
 * 动态获取主策略组名称
 * 优先取原配置中第一个 select 组名；若名称含原始标记则替换为通用名；取不到回退通用名。
 */
function getMainGroupName(config) {
  const normalizeName = (name) => {
    if (typeof name !== 'string') return '';
    let trimmed = name.trim();
    if (!trimmed) return '';
    if (trimmed.includes(ORIGIN_GROUP_KEYWORD)) {
      trimmed = trimmed
        .replace(new RegExp(ORIGIN_GROUP_KEYWORD, 'g'), FALLBACK_GROUP_NAME)
        .trim();
    }
    return trimmed || FALLBACK_GROUP_NAME;
  };

  const groups = config['proxy-groups'];
  if (Array.isArray(groups)) {
    const selectGroup = groups.find(
      (g) => g && g.type === 'select' && typeof g.name === 'string' && g.name.trim()
    );
    if (selectGroup) return normalizeName(selectGroup.name);
  }

  if (typeof config.name === 'string' && config.name.trim()) {
    return normalizeName(config.name);
  }

  return FALLBACK_GROUP_NAME;
}

function main(config) {
  if (!config || typeof config !== 'object') return config;

  const mainGroup = getMainGroupName(config);

  // 动态加入主策略组开关（客户端里显示为一个可选策略条目）
  ruleOptionsEnable[mainGroup] = true;

  // 非策略组开关需要从 Bettbox 的策略组开关列表中排除
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter(
    (key) =>
      key !== '过滤信息节点' &&
      key !== '广告拦截' &&
      key !== '节点倍率' &&
      key !== '自动选择倍率过滤'
  );

  const rawProxies = Array.isArray(config.proxies) ? config.proxies : [];

  // 基础有效性过滤：非对象或 name 非字符串的一律剔除
  const validProxies = rawProxies.filter(
    (proxy) => proxy && typeof proxy.name === 'string'
  );

  // 根据开关决定是否移除「剩余流量 / 距离下次重置 / 套餐到期」信息节点
  const enableFilterInfo = ruleOptionsEnable.过滤信息节点 !== false;
  const proxies = enableFilterInfo
    ? validProxies.filter((proxy) => !INFO_PROXY_REGEX.test(proxy.name))
    : validProxies;

  config.proxies = proxies;

  const proxyNames = proxies.map((proxy) => proxy.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  // ========== 按倍率解析节点 ==========
  const enableRatio = ruleOptionsEnable.节点倍率 !== false && proxyNames.length > 0;
  const ratioMap = new Map(); // 倍率字符串（如 "0.1"）-> 节点名数组
  const noRatioNames = []; // 无倍率标识（不含 x/X/×/*/倍 等）的节点
  if (enableRatio) {
    proxies.forEach((proxy) => {
      const ratio = extractRatio(proxy.name);
      if (ratio !== null) {
        if (!ratioMap.has(ratio)) ratioMap.set(ratio, []);
        ratioMap.get(ratio).push(proxy.name);
      } else {
        noRatioNames.push(proxy.name);
      }
    });
  }

  // 无标识默认一倍组：不含 x/X/×/*/倍 等倍率标识的节点，自动测速择优
  const noRatioGroup =
    enableRatio && noRatioNames.length > 0
      ? {
          name: NO_RATIO_GROUP_NAME,
          type: 'url-test',
          proxies: noRatioNames,
          url: TEST_URL,
          interval: TEST_INTERVAL,
          timeout: TEST_TIMEOUT,
          tolerance: 50, // 延迟相差 50ms 内不来回切换，避免频繁跳节点
        }
      : null;

  // 把每个倍率子组（含无标识默认一倍组，视作 1.0）收集成一个带数值的条目数组，
  // 统一按倍率从低到高排序，避免「无标识 x1」永远落到最末尾。
  const ratioEntries = [];
  if (ratioMap.size > 0) {
    const sortedRatios = Array.from(ratioMap.keys()).sort(
      (a, b) => parseFloat(a) - parseFloat(b)
    );

    sortedRatios.forEach((ratio) => {
      ratioEntries.push({
        ratio: parseFloat(ratio),
        group: {
          name: `倍率 x${ratio}`,
          type: 'url-test', // 原为 select，改为与「自动选择」一致的定时测速
          proxies: ratioMap.get(ratio),
          url: TEST_URL,
          interval: TEST_INTERVAL,
          timeout: TEST_TIMEOUT,
          tolerance: 50, // 延迟相差 50ms 内不来回切换，避免频繁跳节点
        },
      });
    });

    // 无标识默认一倍组按 1.0 倍率参与统一排序
    if (noRatioGroup) {
      ratioEntries.push({ ratio: 1.0, group: noRatioGroup });
    }

    // 数值升序排序；倍率相同时 Array.sort 为稳定排序，倍率 x1 组会排在无标识 x1 组前面
    ratioEntries.sort((a, b) => a.ratio - b.ratio);
  }

  // 排序后的倍率子组（含无标识默认一倍组）
  const ratioSubGroups = ratioEntries.map((e) => e.group);

  // 总览组：仅在有真实倍率节点时创建（全部无标识时直接挂到主组，不再多一层嵌套）
  const ratioOverviewGroup =
    ratioMap.size > 0
      ? {
          name: RATIO_GROUP_NAME,
          type: 'select',
          proxies: [...ratioSubGroups.map((g) => g.name), 'DIRECT'],
        }
      : null;

  // 最终需要追加到 groups 最末尾的倍率相关组
  // 有总览组：按排序输出全部倍率子组（已含无标识 x1）
  // 无总览组但有无标识组：只输出无标识 x1 一组
  const ratioOutputGroups = ratioOverviewGroup
    ? ratioSubGroups
    : noRatioGroup
    ? [noRatioGroup]
    : [];

  // ========== 倍率解析结束 ==========

  const enableAuto = ruleOptionsEnable.自动选择 !== false && proxyNames.length > 0;
  const enableFallback = ruleOptionsEnable.故障转移 !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  // ========== 自动选择倍率过滤 ==========
  // 开启时：倍率 <= AUTO_SELECT_MAX_RATIO 或无倍率标识的节点进入自动选择
  const enableAutoRatioFilter = ruleOptionsEnable.自动选择倍率过滤 !== false;
  let autoTestProxies = proxyNames;
  if (enableAutoRatioFilter) {
    autoTestProxies = proxyNames.filter((name) => {
      const ratio = extractRatio(name);
      if (ratio === null) return true; // 无倍率标识，保留
      return parseFloat(ratio) <= AUTO_SELECT_MAX_RATIO;
    });
    // 保底：过滤后为空则回退全部节点，避免配置校验失败
    if (autoTestProxies.length === 0) autoTestProxies = proxyNames;
  }
  // ========== 自动选择倍率过滤结束 ==========

  const groups = [];

  // 1) 主策略组：自动选择 / 故障转移 / 倍率总览 / 全部节点
  const selectProxies = [];
  if (enableAuto) selectProxies.push('自动选择');
  if (enableFallback) selectProxies.push('故障转移');
  if (ratioOverviewGroup) {
    selectProxies.push(RATIO_GROUP_NAME);
  } else if (noRatioGroup) {
    // 无倍率体系时，直接把无标识默认一倍组挂到主组，保证入口可达
    selectProxies.push(NO_RATIO_GROUP_NAME);
  }
  selectProxies.push(...usableNames);

  groups.push({
    name: mainGroup,
    type: 'select',
    proxies: selectProxies,
    icon: 'https://ronancat.com/icons/clash/v2/fallback.png',
  });

  // 2) 自动选择（url-test，带倍率过滤）
  if (enableAuto) {
    groups.push({
      name: '自动选择',
      type: 'url-test',
      proxies: autoTestProxies,
      url: TEST_URL,
      interval: TEST_INTERVAL,
      timeout: TEST_TIMEOUT,
      icon: 'https://ronancat.com/icons/clash/v2/auto.png',
    });
  }

  // 3) 节点倍率总览组（放在自动选择下面、漏网之鱼上面）
  if (ratioOverviewGroup) groups.push(ratioOverviewGroup);

  // 4) 漏网之鱼（未命中任何规则时的兜底出口）
  const finalProxies = [mainGroup];
  if (ratioOverviewGroup) {
    finalProxies.push(RATIO_GROUP_NAME);
  } else if (noRatioGroup) {
    finalProxies.push(NO_RATIO_GROUP_NAME);
  }
  if (enableAuto) finalProxies.push('自动选择');
  if (enableFallback) finalProxies.push('故障转移');
  finalProxies.push('DIRECT', 'REJECT');

  groups.push({
    name: FINAL_GROUP_NAME,
    type: 'select',
    proxies: finalProxies,
  });

  // 5) 广告拦截（REJECT 优先，可手切 DIRECT 放行）
  if (enableAdblock) {
    groups.push({
      name: ADBLOCK_GROUP_NAME,
      type: 'select',
      proxies: ['REJECT', 'DIRECT', mainGroup],
    });
  }

  // 6) 故障转移（fallback，按顺序取第一个可用节点）
  if (enableFallback) {
    groups.push({
      name: '故障转移',
      type: 'fallback',
      proxies: proxyNames,
      url: TEST_URL,
      interval: TEST_INTERVAL,
      timeout: TEST_TIMEOUT,
    });
  }

  // 7) 倍率子组（含无标识默认一倍组，按倍率从低到高排序）放整组列表最末尾，不占用前 5 个固定位置
  if (ratioOutputGroups.length > 0) groups.push(...ratioOutputGroups);

  config['proxy-groups'] = groups;

  // ===== 规则集 + 规则（按分类自动生成，见文件末尾）=====
  config['rule-providers'] = buildRuleProviders(enableAdblock);
  config.rules = buildProxyRules(mainGroup, enableAdblock);

  config.mode = 'rule';
  config['unified-delay'] = true; // 统一延迟测速口径，避免握手差异导致排序失真
  config['tcp-concurrent'] = true; // 多 IP 域名并发连接，择优
  config.ipv6 = true;

  // DNS 参考 mihomoScript.js 思路：
  // - fake-ip + arc 缓存 + 系统 hosts
  // - 国内 DNS 负责直连/节点解析，国外 DoH 通过主策略组解析
  // - 使用 direct-nameserver 与 nameserver-policy 做国内外分流
  // - 引用本项目已有的 rule-provider，避免依赖不存在的规则集
  config.dns = {
    enable: true,
    ipv6: true,
    'use-hosts': true,
    'cache-algorithm': 'arc',
    'use-system-hosts': true,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/15',
    'fake-ip-range6': '2001:2::1/48',
    'fake-ip-filter': [
      'rule-set:localareanetwork_2',
      'rule-set:direct_36',
      'rule-set:chinamedia_31',
      'rule-set:bilibili_30',
      'rule-set:googlefcm_6',
      '+.local',
      '+.lan',
      '+.arpa',
      'localhost',
      'time.*.com',
      'ntp.*.com',
      '+.market.xiaomi.com',
    ],
    'default-nameserver': [
      '114.114.114.114#DIRECT',
      'tls://223.5.5.5#DIRECT',
      'https://1.12.12.12/dns-query#DIRECT',
    ],
    'proxy-server-nameserver': [
      '114.114.114.114#DIRECT',
      'tls://223.5.5.5#DIRECT',
      'https://doh.pub/dns-query#DIRECT',
    ],
    nameserver: [
      `1.1.1.1#${mainGroup}`,
      `https://dns.google/dns-query#${mainGroup}`,
    ],
    'nameserver-policy': {
      '*': 'system',
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': [
        '223.5.5.5#DIRECT',
        '119.29.29.29#DIRECT',
      ],
      'rule-set:chinamedia_31': [
        '223.5.5.5#DIRECT',
        '119.29.29.29#DIRECT',
      ],
      'rule-set:bilibili_30': [
        '223.5.5.5#DIRECT',
        '119.29.29.29#DIRECT',
      ],
    },
    'direct-nameserver': [
      '223.5.5.5#DIRECT',
      '119.29.29.29#DIRECT',
    ],
    'direct-nameserver-follow-policy': true,
  };

  return config;
}

// ==================== 规则集分类（同分类的链接放在一起） ====================
// 调整走向只需在三个数组之间移动整行：
//   广告拦截[] -> 广告拦截组
//   直连[]     -> DIRECT
//   代理[]     -> 主策略组（走节点）
// 未写 path 的会自动推导为 ./ruleset/<name>.<ext>（text->list / mrs->mrs / 其他->yaml）

const ADBLOCK_CATEGORY = '广告拦截';
const DIRECT_CATEGORY = '直连';
const PROXY_CATEGORY = '代理';

const RULE_PROVIDER_GROUPS = {
  // ==========================================================
  // 一、广告拦截：REJECT 优先（目标组「广告拦截」）
  // ==========================================================
  [ADBLOCK_CATEGORY]: [
    // ACL4SSR1 网页广告：横幅、弹窗、统计脚本域名（doubleclick、adsrvmedia 等）
    // 类型：classical + text 文本
    {
      name: 'banad_4',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/BanAD.list',
      format: 'text',
    },
    // ACL4SSR1 应用内广告：APP 内置广告 SDK / 统计埋点（友盟、mopub、vungle 等）
    // 类型：classical + text 文本
    {
      name: 'banprogramad_5',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/BanProgramAD.list',
      format: 'text',
    },
    // cmliu Adobe 列表：拦截 Adobe 全家桶授权/破解验证与更新检查域名
    // 类型：classical + text 文本（本质是 REJECT 域名清单）
    {
      name: 'adobe_40',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/adobe.list',
      format: 'text',
    },
    // cmliu IDM 列表：拦截 IDM 破解/激活校验域名，防弹窗与失效
    // 类型：classical + text 文本（REJECT 域名清单）
    {
      name: 'idm_41',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/IDM.list',
      format: 'text',
    },
  ],

  // ==========================================================
  // 二、直连：原「🎯 全球直连」及同义规则（目标 DIRECT）
  // ==========================================================
  [DIRECT_CATEGORY]: [
    // 局域网 / 私有地址：192.168/16、10/8、172.16/12、.lan、mDNS、路由器后台等
    // 类型：classical + text 文本（域名 + IP-CIDR 混合）
    {
      name: 'localareanetwork_2',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/LocalAreaNetwork.list',
      format: 'text',
    },
    // 保留/非标 IP 段白名单（0.0.0.0/8、240.0.0.0/4 等），避免被误判进代理
    // 类型：classical + text 文本（以 IP-CIDR 为主）
    {
      name: 'unban_3',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/UnBan.list',
      format: 'text',
    },
    // Cloudflare 优选 IP / CFnat 相关域名：这类地址再走代理只会绕远，直接直连
    // 类型：classical + text 文本
    {
      name: 'cfnat_1',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/CFnat.list',
      format: 'text',
    },
    // ShellClash 通用国内直连清单：常见国内网站/CDN 域名集合
    // 类型：classical + text 文本
    {
      name: 'direct_36',
      url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/direct.list',
      format: 'text',
    },

    // ================== 已停用：chinadomain_37 ==================
    // 停用原因：ChinaDomain.list 内含 googleapis.cn / Google Play 相关域名，
    // 而「直连类」规则排在「代理类」之前，会把 Play 商店的下载与校验请求强制 DIRECT，
    // 表现为 Play 商店能打开、但下载/更新应用卡住或报错。
    // 恢复方法：把下面整块 { ... } 取消注释（RULE-SET 行由本数组自动生成，会一并恢复）。
    //
    // // ACL4SSR1 国内域名大集合：覆盖绝大多数国内站点与第三方 CDN
    // // 类型：classical + text 文本
    // {
    //   name: 'chinadomain_37',
    //   url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ChinaDomain.list',
    //   format: 'text',
    // },
    // ==========================================================

    // ACL4SSR1 国内大厂 IP 段：阿里/腾讯/百度/字节等自有 IP，避免 GEOIP 误判
    // 类型：ipcidr（只放 IP-CIDR 段，匹配最快）
    {
      name: 'chinacompanyip_38',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/ChinaCompanyIp.yaml',
      behavior: 'ipcidr',
    },
    // 国内视频/媒体：爱奇艺、优酷、腾讯视频、抖音、快手等，直连才不卡
    // 类型：classical + text 文本
    {
      name: 'chinamedia_31',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ChinaMedia.list',
      format: 'text',
    },
    // Steam 国区（完美世界/CDN）下载与商店域名，直连下载速度更快、不吃流量
    // 类型：classical + yaml 列表
    {
      name: 'steamcn_8',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/SteamCN.yaml',
    },
    // 哔哩哔哩主站 / 直播 / CDN 域名（bilibili.com、bilivideo.com 等）
    // 类型：classical + yaml 列表
    {
      name: 'bilibili_30',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Bilibili.yaml',
    },
    // 哔哩哔哩港澳台版（bilibili.tv 等）域名，原订阅该组即全球直连
    // 类型：classical + yaml 列表
    {
      name: 'bilibilihmt_29',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/BilibiliHMT.yaml',
    },
    // 常见下载站 / 软件源 / 网盘下载域名，直连更省流量
    // 类型：classical + text 文本
    {
      name: 'download_39',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Download.list',
      format: 'text',
    },
  ],

  // ==========================================================
  // 三、代理：走节点（目标 = 主策略组，即「代理」/ 原主组名）
  // ==========================================================
  [PROXY_CATEGORY]: [
    // Google Play 商店：下载/校验域名（services.googleapis.cn、xn--ngstr-lra8j.com 等）
    // 类型：classical + text 文本
    {
      name: 'playstore_0',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/PlayStore.list',
      format: 'text',
    },
    // Google 中国可访问域名（google.cn、gstatic.cn 等）：走节点保证与其它 Google 服务一致
    // 类型：classical + yaml 列表
    {
      name: 'googlecn_7',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/GoogleCN.yaml',
    },
    // Google FCM 推送（mtalk.google.com、firebase 等）：走节点才能收到境外 App 推送
    // 类型：classical + yaml 列表
    {
      name: 'googlefcm_6',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/GoogleFCM.yaml',
    },
    // Telegram：域名 + 官方 IP 段（91.108.x、149.154.x，带 no-resolve），一次覆盖全部 TG 流量
    // 类型：classical + yaml 列表（域名与 IP-CIDR 混合）
    {
      name: 'telegram_13',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Telegram.yaml',
    },
    // OpenAI / ChatGPT 域名（含 chatgpt.com、oaistatic、oaiusercontent）
    // 类型：classical + yaml 列表
    {
      name: 'openai_14',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/OpenAi.yaml',
    },
    // 通用 AI 服务集合：Gemini、Perplexity、Grok、Character.AI 等境外 AI 站点
    // 类型：classical + text 文本
    {
      name: 'ai_15',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/ai.list',
      format: 'text',
    },
    // Microsoft Copilot（copilot.microsoft.com 等）域名
    // 类型：classical + text 文本
    {
      name: 'copilot_16',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Copilot.list',
      format: 'text',
    },
    // GitHub Copilot 及其后端域名（单独拆分，便于和 Copilot 分开维护）
    // 类型：classical + text 文本
    {
      name: 'githubcopilot_17',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/GithubCopilot.list',
      format: 'text',
    },
    // Anthropic Claude（claude.ai、anthropic.com）域名
    // 类型：classical + text 文本
    {
      name: 'claude_18',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Claude.list',
      format: 'text',
    },
    // Cloudflare 全量 IP 段：让走 CF 的站点/节点流量统一从代理出，规避直连被阻断
    // 类型：classical + text 文本（内容实际是 IP-CIDR，故放在代理类靠后位置）
    {
      name: 'cloudflarecidr_19',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/CloudflareCIDR.list',
      format: 'text',
    },
    // YouTube / Google 视频相关域名（ytimg、googlevideo 等）
    // 类型：classical + yaml 列表
    {
      name: 'youtube_26',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/YouTube.yaml',
    },
    // Netflix 域名（含 nflxvideo 等流媒体 CDN）
    // 类型：classical + yaml 列表
    {
      name: 'netflix_27',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Netflix.yaml',
    },
    // 巴哈姆特动画疯（台湾站）域名
    // 类型：classical + yaml 列表
    {
      name: 'bahamut_28',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Bahamut.yaml',
    },
    // 需代理的国外流媒体/媒体域名集合（Disney+、HBO、Spotify 等）
    // 类型：classical + text 文本
    {
      name: 'proxymedia_32',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ProxyMedia.list',
      format: 'text',
    },
    // Emby 媒体服务器域名（自建/私有 Emby 走代理访问）
    // 类型：classical + text 文本
    {
      name: 'emby_33',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Emby.list',
      format: 'text',
    },
    // Bing 搜索域名（cn.bing.com 除外，那条在内网/直连规则里已处理）
    // 类型：classical + yaml 列表
    {
      name: 'bing_9',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Bing.yaml',
    },
    // OneDrive 同步相关域名
    // 类型：classical + yaml 列表
    {
      name: 'onedrive_10',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/OneDrive.yaml',
    },
    // 微软通用服务域名（Live、Office、MSN 等）
    // 类型：classical + yaml 列表
    {
      name: 'microsoft_11',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Microsoft.yaml',
    },
    // 苹果服务域名：iCloud、App Store、OCSP 证书校验、mzstatic 等
    // 类型：classical + yaml 列表
    {
      name: 'apple_12',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Apple.yaml',
    },
    // 网易云音乐域名（海外访问时走节点解除区域限制；国内 IP 仍由 GEOIP,CN 兜底直连）
    // 类型：classical + yaml 列表
    {
      name: 'neteasemusic_20',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/NetEaseMusic.yaml',
    },
    // Epic 游戏商店 / 启动器域名
    // 类型：classical + yaml 列表
    {
      name: 'epic_21',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Epic.yaml',
    },
    // EA Origin 平台域名
    // 类型：classical + yaml 列表
    {
      name: 'origin_22',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Origin.yaml',
    },
    // 索尼 PSN / PlayStation 服务域名
    // 类型：classical + yaml 列表
    {
      name: 'sony_23',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Sony.yaml',
    },
    // Steam 国际站（商店/社区/好友），国区下载已由 steamcn_8 单独直连
    // 类型：classical + yaml 列表
    {
      name: 'steam_24',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Steam.yaml',
    },
    // 任天堂 Nintendo / eShop 服务域名
    // 类型：classical + yaml 列表
    {
      name: 'nintendo_25',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Nintendo.yaml',
    },
    // Gfwlist 转换后的代理域名大集合：境外被封站点总表，放在较后位置做补漏
    // 类型：classical + yaml 列表
    {
      name: 'proxygfwlist_34',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/ProxyGFWlist.yaml',
    },
    // ShellClash 需代理域名清单：与 Gfwlist 互补，补齐新站/小众站
    // 类型：classical + text 文本
    {
      name: 'proxy_35',
      url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/proxy.list',
      format: 'text',
    },
  ],
};

// ==================== 固定规则（不依赖订阅，永远生效） ====================

// 放在最前：本地/内网直连 + Google Play 优先走代理
// 注意：__MAIN_GROUP__ 会在 buildProxyRules 中替换成动态主策略组名
const FIXED_RULES_HEAD = [
  // ---- 本地 / 内网：固定直连 ----
  'DOMAIN-SUFFIX,local,DIRECT', // mDNS / 局域网域名
  'DOMAIN,injections.adguard.org,DIRECT', // AdGuard 本地证书注入
  'DOMAIN,local.adguard.org,DIRECT', // AdGuard 本地过滤域名
  'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve', // IPv4 回环
  'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve', // 私有 A 类
  'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve', // 私有 B 类
  'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve', // 私有 C 类
  'IP-CIDR,100.64.0.0/10,DIRECT,no-resolve', // 运营商级 NAT（Tailscale 等）
  'IP-CIDR,224.0.0.0/4,DIRECT,no-resolve', // 组播
  'IP-CIDR6,fe80::/10,DIRECT,no-resolve', // IPv6 链路本地

  // ---- Google Play：必须抢在直连列表之前走代理，否则下载/更新会失败 ----
  'DOMAIN-SUFFIX,services.googleapis.cn,__MAIN_GROUP__', // Play 服务域名（国内解析别名）
  'DOMAIN-SUFFIX,xn--ngstr-lra8j.com,__MAIN_GROUP__', // Play 商店下载域名（IDN 形式）
  'DOMAIN,play.google.com,__MAIN_GROUP__', // Play 商店网页/接口
  'DOMAIN,android.clients.google.com,__MAIN_GROUP__', // Play 商店客户端接口（下载校验）
];

/**
 * 生成 rule-providers（按分类展开成 name -> provider 的映射）
 * 自动补全 type/behavior/format/path/interval 默认值
 */
function buildRuleProviders(enableAdblock) {
  const providers = {};

  Object.keys(RULE_PROVIDER_GROUPS).forEach((category) => {
    // 广告拦截关闭时，整组广告规则集都不生成
    if (category === ADBLOCK_CATEGORY && !enableAdblock) return;

    RULE_PROVIDER_GROUPS[category].forEach((entry) => {
      const { name, url, path, behavior, format, interval } = entry;
      const fmt = format || 'yaml';
      const ext = fmt === 'text' ? 'list' : fmt === 'mrs' ? 'mrs' : 'yaml';

      providers[name] = {
        type: 'http', // 远程下载
        behavior: behavior || 'classical', // 默认混合规则
        format: fmt, // yaml / text / mrs
        url,
        path: path || `./ruleset/${name}.${ext}`, // 本地缓存文件名，按格式推导扩展名
        interval: interval || 86400, // 默认 24 小时更新
      };
    });
  });

  return providers;
}

/**
 * 生成 rules
 * 顺序：固定规则(内网直连 + Play 走代理) -> 广告拦截 -> 直连类 -> 代理类
 *       -> GEOIP,CN 直连 -> MATCH 漏网之鱼
 */
function buildProxyRules(mainGroup, enableAdblock) {
  // 固定规则里的 __MAIN_GROUP__ 统一替换为动态主组名
  const rules = FIXED_RULES_HEAD.map((line) =>
    line.replace(/__MAIN_GROUP__/g, mainGroup)
  );

  // 1) 广告拦截规则集：先拦，避免广告域名命中后面的直连/代理
  if (enableAdblock) {
    RULE_PROVIDER_GROUPS[ADBLOCK_CATEGORY].forEach((p) => {
      rules.push(`RULE-SET,${p.name},${ADBLOCK_GROUP_NAME}`);
    });
  }

  // 2) 直连规则集：彻底走本地网络
  RULE_PROVIDER_GROUPS[DIRECT_CATEGORY].forEach((p) => {
    rules.push(`RULE-SET,${p.name},DIRECT`);
  });

  // 3) 代理规则集：统一进主策略组（走节点）
  RULE_PROVIDER_GROUPS[PROXY_CATEGORY].forEach((p) => {
    rules.push(`RULE-SET,${p.name},${mainGroup}`);
  });

  // 4) 国内 IP 直连兜底：能减少不必要的代理流量
  rules.push('GEOIP,CN,DIRECT');

  // 5) 未命中任何规则 -> 漏网之鱼组
  rules.push(`MATCH,${FINAL_GROUP_NAME}`);

  return rules;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    main,
    Compatible_With_Bettbox,
    ruleOptionsEnable,
  };
}
