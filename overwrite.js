/**
 * 代理分流覆写脚本（动态主组名 + 订阅规则集分类 + 广告拦截 + 漏网之鱼 + 倍率分组）
 *
 * 说明：
 * 1. 不包含任何真实节点信息，节点来自订阅；
 * 2. 组顺序：主策略组 -> 自动选择 -> 节点倍率(总览组) -> 漏网之鱼 -> 广告拦截；
 *    故障转移若开启放在其后；倍率子组放在最末尾；
 * 3. 主策略组名称根据原配置动态获取，并自动替换原标记；
 * 4. DNS 使用海外 Cloudflare；
 * 5. rule-providers 来自「六扇门订阅」YAML，按分类集中管理（广告拦截 / 直连 / 代理）：
 *      广告拦截 -> 广告拦截组（REJECT 优先）
 *      直连     -> DIRECT
 *      代理     -> 主策略组（走节点）
 *    新增/删除规则集只需在对应分类数组里增删一行，规则会自动同步生成；
 * 6. 支持按节点名称倍率（x0.1 / 1.0X / -0.3 倍 等）自动生成倍率分类组；
 * 7. 自动选择默认过滤倍率 > AUTO_SELECT_MAX_RATIO 的节点；
 * 8. 可通过 过滤信息节点 / 广告拦截 / 节点倍率 / 自动选择倍率过滤 开关控制行为。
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

// 自动选择的倍率上限（默认 2，可改为 4 / 5 / 6 等）
const AUTO_SELECT_MAX_RATIO = 2;

const ruleOptionsEnable = {
  自动选择: true,
  故障转移: false,
  过滤信息节点: false, // true=移除订阅信息节点；false=保留
  广告拦截: true, // true=启用广告拦截组与广告规则；false=全部不生成
  节点倍率: true, // true=启用倍率分组
  自动选择倍率过滤: true, // true=超过 AUTO_SELECT_MAX_RATIO 的节点不进自动选择
};

const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

/**
 * 从节点名称中提取倍率。
 * 支持：x0.1 / X1.0 / ×0.1 / *0.1 / 0.1x / 1.0X / 0.1倍 / -0.3 倍（全角数字亦可）
 */
function extractRatio(name) {
  if (typeof name !== 'string') return null;

  const normalized = name
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');

  let m = normalized.match(/(?:[xX×*Ｘｘ])\s*(\d+(?:\.\d+)?)/);
  if (m) return m[1];

  m = normalized.match(/(\d+(?:\.\d+)?)\s*[xX×*Ｘｘ]/);
  if (m) return m[1];

  m = normalized.match(/(\d+(?:\.\d+)?)\s*倍/);
  if (m) return m[1];

  return null;
}

/**
 * 动态获取主策略组名称（原配置第一个 select 组名，替换掉原始标记）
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

  // 动态加入主策略组开关
  ruleOptionsEnable[mainGroup] = true;

  // 非策略组开关需要从 Bettbox 策略组开关中排除
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter(
    (key) =>
      key !== '过滤信息节点' &&
      key !== '广告拦截' &&
      key !== '节点倍率' &&
      key !== '自动选择倍率过滤'
  );

  const rawProxies = Array.isArray(config.proxies) ? config.proxies : [];
  const validProxies = rawProxies.filter(
    (proxy) => proxy && typeof proxy.name === 'string'
  );

  const enableFilterInfo = ruleOptionsEnable.过滤信息节点 !== false;
  const proxies = enableFilterInfo
    ? validProxies.filter((proxy) => !INFO_PROXY_REGEX.test(proxy.name))
    : validProxies;

  config.proxies = proxies;

  const proxyNames = proxies.map((proxy) => proxy.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  // ========== 按倍率解析节点 ==========
  const enableRatio = ruleOptionsEnable.节点倍率 !== false && proxyNames.length > 0;
  const ratioMap = new Map();
  if (enableRatio) {
    proxies.forEach((proxy) => {
      const ratio = extractRatio(proxy.name);
      if (ratio !== null) {
        if (!ratioMap.has(ratio)) ratioMap.set(ratio, []);
        ratioMap.get(ratio).push(proxy.name);
      }
    });
  }

  const ratioGroups = [];
  const ratioGroupNames = [];
  if (ratioMap.size > 0) {
    const sortedRatios = Array.from(ratioMap.keys()).sort(
      (a, b) => parseFloat(a) - parseFloat(b)
    );

    sortedRatios.forEach((ratio) => {
      const groupName = `倍率 x${ratio}`;
      ratioGroupNames.push(groupName);
      ratioGroups.push({
        name: groupName,
        type: 'select',
        proxies: ratioMap.get(ratio),
      });
    });

    ratioGroups.push({
      name: RATIO_GROUP_NAME,
      type: 'select',
      proxies: [...ratioGroupNames, 'DIRECT'],
    });
  }
  // ========== 倍率解析结束 ==========

  const enableAuto = ruleOptionsEnable.自动选择 !== false && proxyNames.length > 0;
  const enableFallback = ruleOptionsEnable.故障转移 !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  // ========== 自动选择倍率过滤 ==========
  const enableAutoRatioFilter = ruleOptionsEnable.自动选择倍率过滤 !== false;
  let autoTestProxies = proxyNames;
  if (enableAutoRatioFilter) {
    autoTestProxies = proxyNames.filter((name) => {
      const ratio = extractRatio(name);
      if (ratio === null) return true;
      return parseFloat(ratio) <= AUTO_SELECT_MAX_RATIO;
    });
    if (autoTestProxies.length === 0) autoTestProxies = proxyNames;
  }
  // ========== 自动选择倍率过滤结束 ==========

  const groups = [];

  // 1) 主策略组
  const selectProxies = [];
  if (enableAuto) selectProxies.push('自动选择');
  if (enableFallback) selectProxies.push('故障转移');
  if (ratioGroups.length > 0) selectProxies.push(RATIO_GROUP_NAME);
  selectProxies.push(...usableNames);

  groups.push({
    name: mainGroup,
    type: 'select',
    proxies: selectProxies,
    icon: 'https://ronancat.com/icons/clash/v2/fallback.png',
  });

  // 2) 自动选择（带倍率过滤）
  if (enableAuto) {
    groups.push({
      name: '自动选择',
      type: 'url-test',
      proxies: autoTestProxies,
      url: 'http://www.gstatic.com/generate_204',
      interval: 86400,
      icon: 'https://ronancat.com/icons/clash/v2/auto.png',
    });
  }

  const ratioOverviewGroup = ratioGroups.find((g) => g.name === RATIO_GROUP_NAME) || null;
  const ratioSubGroups = ratioGroups.filter((g) => g.name !== RATIO_GROUP_NAME);

  // 3) 节点倍率总览组
  if (ratioOverviewGroup) groups.push(ratioOverviewGroup);

  // 4) 漏网之鱼
  const finalProxies = [mainGroup];
  if (ratioGroups.length > 0) finalProxies.push(RATIO_GROUP_NAME);
  if (enableAuto) finalProxies.push('自动选择');
  if (enableFallback) finalProxies.push('故障转移');
  finalProxies.push('DIRECT', 'REJECT');

  groups.push({
    name: FINAL_GROUP_NAME,
    type: 'select',
    proxies: finalProxies,
  });

  // 5) 广告拦截
  if (enableAdblock) {
    groups.push({
      name: ADBLOCK_GROUP_NAME,
      type: 'select',
      proxies: ['REJECT', 'DIRECT', mainGroup],
    });
  }

  // 6) 故障转移
  if (enableFallback) {
    groups.push({
      name: '故障转移',
      type: 'fallback',
      proxies: proxyNames,
      url: 'http://www.gstatic.com/generate_204',
      interval: 7200,
    });
  }

  // 7) 倍率子组放最末尾
  if (ratioSubGroups.length > 0) groups.push(...ratioSubGroups);

  config['proxy-groups'] = groups;

  // ===== 规则集 + 规则（全部来自订阅 YAML，按分类自动生成）=====
  config['rule-providers'] = buildRuleProviders(enableAdblock);
  config.rules = buildProxyRules(mainGroup, enableAdblock);

  config.mode = 'rule';
  config['unified-delay'] = true;
  config['tcp-concurrent'] = true;
  config.ipv6 = true;

  // DNS 使用海外 Cloudflare
  config.dns = {
    enable: true,
    ipv6: true,
    'default-nameserver': ['1.1.1.1', '1.0.0.1'],
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/16',
    'use-hosts': true,
    'respect-rules': true,
    'proxy-server-nameserver': ['1.1.1.1', '1.0.0.1'],
    nameserver: ['https://cloudflare-dns.com/dns-query', 'https://1.1.1.1/dns-query'],
    fallback: ['1.1.1.1', '1.0.0.1'],
    'fallback-filter': {
      geoip: true,
      'geoip-code': 'CN',
      geosite: ['gfw'],
      ipcidr: ['240.0.0.0/4'],
      domain: ['+.google.com', '+.facebook.com', '+.youtube.com'],
    },
  };

  return config;
}

// ==================== 规则集分类（同分类的链接放在一起） ====================
// 想调整某条规则集的走向，只需把它在下面数组之间移动：
//   广告拦截[] -> 广告拦截组
//   直连[]     -> DIRECT
//   代理[]     -> 主策略组（走节点）

const ADBLOCK_CATEGORY = '广告拦截';
const DIRECT_CATEGORY = '直连';
const PROXY_CATEGORY = '代理';

const RULE_PROVIDER_GROUPS = {
  // ---------- 广告拦截：REJECT 优先 ----------
  [ADBLOCK_CATEGORY]: [
    // 主广告拦截库（mrs 二进制，更新快）
    {
      name: 'adblock_mrs',
      url: 'https://cdn.jsdelivr.net/gh/REIJI007/AdBlock_Rule_For_Clash@main/adblock_reject.mrs',
      format: 'mrs',
      interval: 1200,
    },
    // ACL4SSR 网页广告 / 应用内广告 / 破解拦截
    {
      name: 'banad_4',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/BanAD.list',
      format: 'text',
    },
    {
      name: 'banprogramad_5',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/BanProgramAD.list',
      format: 'text',
    },
    {
      name: 'adobe_40',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/adobe.list',
      format: 'text',
    },
    {
      name: 'idm_41',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/IDM.list',
      format: 'text',
    },
  ],

  // ---------- 直连：原「🎯 全球直连」及同义规则 ----------
  [DIRECT_CATEGORY]: [
    // 局域网 / 保留地址
    {
      name: 'localareanetwork_2',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/LocalAreaNetwork.list',
      format: 'text',
    },
    {
      name: 'unban_3',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/UnBan.list',
      format: 'text',
    },
    {
      name: 'cfnat_1',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/refs/heads/main/Clash/CFnat.list',
      format: 'text',
    },
    // 国内域名 / 国内公司 IP
    {
      name: 'direct_36',
      url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/direct.list',
      format: 'text',
    },
    {
      name: 'chinadomain_37',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ChinaDomain.list',
      format: 'text',
    },
    {
      name: 'chinacompanyip_38',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/ChinaCompanyIp.yaml',
      behavior: 'ipcidr',
    },
    // 国内媒体 / Steam 国区 / B 站
    {
      name: 'chinamedia_31',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ChinaMedia.list',
      format: 'text',
    },
    {
      name: 'steamcn_8',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/SteamCN.yaml',
    },
    {
      name: 'bilibili_30',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Bilibili.yaml',
    },
    {
      name: 'bilibilihmt_29',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/BilibiliHMT.yaml',
    },
    // 下载
    {
      name: 'download_39',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Download.list',
      format: 'text',
    },
  ],

  // ---------- 代理：走节点（主策略组） ----------
  [PROXY_CATEGORY]: [
    // 应用商店 / 谷歌
    {
      name: 'playstore_0',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/refs/heads/main/Clash/PlayStore.list',
      format: 'text',
    },
    {
      name: 'googlecn_7',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/GoogleCN.yaml',
    },
    {
      name: 'googlefcm_6',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/GoogleFCM.yaml',
    },
    // 即时通讯
    {
      name: 'telegram_13',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Telegram.yaml',
    },
    // AI 服务
    {
      name: 'openai_14',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/OpenAi.yaml',
    },
    {
      name: 'ai_15',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/refs/heads/main/Clash/ai.list',
      format: 'text',
    },
    {
      name: 'copilot_16',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/Copilot.list',
      format: 'text',
    },
    {
      name: 'githubcopilot_17',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/GithubCopilot.list',
      format: 'text',
    },
    {
      name: 'claude_18',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/Claude.list',
      format: 'text',
    },
    // Cloudflare 网段
    {
      name: 'cloudflarecidr_19',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/CloudflareCIDR.list',
      format: 'text',
    },
    // 流媒体
    {
      name: 'youtube_26',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/YouTube.yaml',
    },
    {
      name: 'netflix_27',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Netflix.yaml',
    },
    {
      name: 'bahamut_28',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Bahamut.yaml',
    },
    {
      name: 'proxymedia_32',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ProxyMedia.list',
      format: 'text',
    },
    {
      name: 'emby_33',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR/main/Clash/Emby.list',
      format: 'text',
    },
    // 微软 / 苹果 / 音乐 / 游戏平台
    {
      name: 'bing_9',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Bing.yaml',
    },
    {
      name: 'onedrive_10',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/OneDrive.yaml',
    },
    {
      name: 'microsoft_11',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Microsoft.yaml',
    },
    {
      name: 'apple_12',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Apple.yaml',
    },
    {
      name: 'neteasemusic_20',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/NetEaseMusic.yaml',
    },
    {
      name: 'epic_21',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Epic.yaml',
    },
    {
      name: 'origin_22',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Origin.yaml',
    },
    {
      name: 'sony_23',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Sony.yaml',
    },
    {
      name: 'steam_24',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Steam.yaml',
    },
    {
      name: 'nintendo_25',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Nintendo.yaml',
    },
    // 通用代理列表 / Gfwlist
    {
      name: 'proxygfwlist_34',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/ProxyGFWlist.yaml',
    },
    {
      name: 'proxy_35',
      url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/proxy.list',
      format: 'text',
    },
  ],
};

// 固定规则（内网 / 本地 / Play 商店域名），不依赖订阅
const FIXED_RULES_HEAD = [
  'DOMAIN-SUFFIX,local,DIRECT',
  'DOMAIN,injections.adguard.org,DIRECT',
  'DOMAIN,local.adguard.org,DIRECT',
  'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
  'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
  'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve',
  'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
  'IP-CIDR,100.64.0.0/10,DIRECT,no-resolve',
  'IP-CIDR,224.0.0.0/4,DIRECT,no-resolve',
  'IP-CIDR6,fe80::/10,DIRECT,no-resolve',
];

const FIXED_RULES_TAIL = [
  'DOMAIN-SUFFIX,services.googleapis.cn,__MAIN_GROUP__',
  'DOMAIN-SUFFIX,xn--ngstr-lra8j.com,__MAIN_GROUP__',
];

/**
 * 生成 rule-providers
 */
function buildRuleProviders(enableAdblock) {
  const providers = {};

  Object.keys(RULE_PROVIDER_GROUPS).forEach((category) => {
    if (category === ADBLOCK_CATEGORY && !enableAdblock) return;

    RULE_PROVIDER_GROUPS[category].forEach((entry) => {
      const { name, url, path, behavior, format, interval } = entry;
      const fmt = format || 'yaml';
      const ext = fmt === 'text' ? 'list' : fmt === 'mrs' ? 'mrs' : 'yaml';

      providers[name] = {
        type: 'http',
        behavior: behavior || 'classical',
        format: fmt,
        url,
        path: path || `./ruleset/${name}.${ext}`,
        interval: interval || 86400,
      };
    });
  });

  return providers;
}

/**
 * 生成 rules：广告拦截 -> 广告拦截组；直连 -> DIRECT；其余 -> 主策略组；末尾 GEOIP CN 直连 + MATCH 漏网之鱼
 */
function buildProxyRules(mainGroup, enableAdblock) {
  const rules = [...FIXED_RULES_HEAD];

  if (enableAdblock) {
    RULE_PROVIDER_GROUPS[ADBLOCK_CATEGORY].forEach((p) => {
      rules.push(`RULE-SET,${p.name},${ADBLOCK_GROUP_NAME}`);
    });
  }

  RULE_PROVIDER_GROUPS[DIRECT_CATEGORY].forEach((p) => {
    rules.push(`RULE-SET,${p.name},DIRECT`);
  });

  RULE_PROVIDER_GROUPS[PROXY_CATEGORY].forEach((p) => {
    rules.push(`RULE-SET,${p.name},${mainGroup}`);
  });

  FIXED_RULES_TAIL.forEach((line) => {
    rules.push(line.replace(/__MAIN_GROUP__/g, mainGroup));
  });

  rules.push('GEOIP,CN,DIRECT');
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
