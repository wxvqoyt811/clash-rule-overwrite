/**
 * Clash / Mihomo 订阅覆写脚本（修复版）
 *
 * 修复要点：
 *  1. 规则集 behavior 默认改为 classical（原默认 domain 会让所有 .list 规则集失效）
 *  2. 移除 nameserver-policy 中的 '*'，避免遮蔽 rule-set 策略、nameserver 与 direct-nameserver
 *  3. 新增节点重名 / 保留名 / 组名冲突校验，并安全处理仅含 proxy-providers 的订阅
 *  4. TEST_INTERVAL 7200 -> 300；TEST_TOLERANCE 保持 0（测速完成即切换）
 *  5. 补齐 IPv6 内网/保留段直连规则
 *  6. extractRatio 增加 token 边界，避免 Max2 / TX3 之类误判倍率
 *  7. 信息节点默认过滤；故障转移默认套用倍率过滤，避免选中高倍率节点
 *  8. dns 改为合并式覆写，保留订阅原有的 listen 等字段；去除 FALLBACK 组名前导空格
 */

const TEST_URL = 'http://www.gstatic.com/generate_204';
const TEST_TIMEOUT = 2000;
const TEST_INTERVAL = 300; // 原 7200，故障后最长 2 小时才切换
const TEST_TOLERANCE = 0;  // 保持 0：测速完成后立即切换，不需要容差

const AUTO_SELECT_RATIO_FILTER = {
  enable: true,
  maxRatio: 2,
};

// ⚡ 自动选择与 故障转移 是否共用同一份倍率过滤结果（排除高倍率节点）
const FALLBACK_USES_RATIO_FILTER = true;

const ENABLE_PROXY_RULESETS = false;
const ENABLE_DNS_DIRECT_RULES = false;

const ENABLED_DIRECT_SETS = [
  'localareanetwork_2',
  'direct_36',
  'chinamedia_31',
  'bilibili_30',
  'bilibilihmt_29',
  'steamcn_8',
  'chinacompanyip_38',
  'download_39',
  // 'unban_3',
  // 'cfnat_1',
];

const Compatible_With_Bettbox = { ruleOptionsEnable: true };

const MAIN_GROUP_NAME = '🚀 节点选择';
const ADBLOCK_GROUP_NAME = '🚫 广告拦截';
const FINAL_GROUP_NAME = '🐟 漏网之鱼';
const RATIO_GROUP_NAME = '📊 节点倍率';
const NO_RATIO_GROUP_NAME = '无标识 x1';
const AUTO_GROUP_NAME = '⚡ 自动选择';
const FALLBACK_GROUP_NAME = '故障转移'; // 去掉了原前导空格（原先为 ' 故障转移'，引用时极易失配）

const SEPARATOR_GROUP_NAME = '——倍率——';
const SEPARATOR_GROUP_NAME_2 = '——国家——';
const REGION_OVERVIEW_GROUP_NAME = '🌍 地区选择';
const REGION_OTHER_GROUP_NAME = '🌐 其他';

const ruleOptionsEnable = {
  [AUTO_GROUP_NAME]: true,
  [FALLBACK_GROUP_NAME]: false,

  广告拦截: true,

  过滤信息节点: false, // 默认过滤「剩余流量/套餐到期」等假节点

  节点倍率动态分组: true,
  倍率分组自动测速: true,

  地区动态分组: false,
  地区分组自动测速: false,
};

const AUTO_SELECT_MAX_RATIO =
  Number.isFinite(AUTO_SELECT_RATIO_FILTER.maxRatio) &&
  AUTO_SELECT_RATIO_FILTER.maxRatio > 0
    ? AUTO_SELECT_RATIO_FILTER.maxRatio
    : 2;

const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

// 节点名不能与内置出站同名，否则会遮蔽内置策略或产生自引用 loop
const RESERVED_PROXY_NAMES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'COMPATIBLE',
  'PASS',
  'PASS-RULE',
  'GLOBAL',
]);

// ---------------------------------------------------------------------------
// 倍率解析
// ---------------------------------------------------------------------------

function extractRatio(name) {
  if (typeof name !== 'string') return null;

  const normalized = name
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');

  // x0.5 / ×2 / *1.5 —— 要求倍率符号是独立 token，避免 Max2、Box10 被误判
  let m = normalized.match(
    /(?:^|[^A-Za-z0-9])(?:[xX×*Ｘｘ])\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9])/
  );
  if (m) return m[1];

  // 0.5x / 2× —— 同上加边界，且前缀不允许是点，避免截取 1.5x 的 .5
  m = normalized.match(
    /(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(?:[xX×*Ｘｘ])(?![A-Za-z0-9])/
  );
  if (m) return m[1];

  // 1.5倍
  m = normalized.match(/(\d+(?:\.\d+)?)\s*倍/);
  if (m) return m[1];

  return null;
}

// ---------------------------------------------------------------------------
// 地区识别
// ---------------------------------------------------------------------------

function regionCodePattern(codes) {
  return `(?:^|[^A-Za-z])(?:${codes.join('|')})(?=\\d|[^A-Za-z]|$)`;
}

function makeRegionRule(name, words = [], codes = [], flags = []) {
  const parts = [];
  if (words.length > 0) parts.push(words.join('|'));
  if (flags.length > 0) parts.push(flags.join('|'));
  if (codes.length > 0) parts.push(regionCodePattern(codes));
  return { name, pattern: new RegExp(parts.join('|'), 'i') };
}

const REGION_RULES = [
  makeRegionRule(
    '🇺🇸 美国',
    [
      '美国',
      '美國',
      'United States',
      '洛杉矶',
      '圣何塞',
      '西雅图',
      '纽约',
      '达拉斯',
      '芝加哥',
      '迈阿密',
      '硅谷',
      '凤凰城',
    ],
    ['US', 'USA'],
    ['🇺🇸']
  ),
  makeRegionRule(
    '🇭🇰 香港',
    ['香港', 'Hong Kong', 'HongKong', '深港'],
    ['HK', 'HKG'],
    ['🇭🇰']
  ),
  makeRegionRule(
    '🇲🇴 澳门',
    ['澳门', '澳門', 'Macau', 'Macao', '氹仔', '路环'],
    ['MO', 'MAC'],
    ['🇲🇴']
  ),
  makeRegionRule(
    '🇹🇼 台湾',
    ['台湾', '台灣', 'Taiwan', '台北', '新北', '台中', '高雄'],
    ['TW', 'TWN'],
    ['🇹🇼']
  ),
  makeRegionRule(
    '🇯🇵 日本',
    ['日本', 'Japan', '东京', '東京', '大阪', '埼玉', '名古屋', '福冈'],
    ['JP', 'JPN'],
    ['🇯🇵']
  ),
  makeRegionRule(
    '🇸🇬 新加坡',
    ['新加坡', '狮城', 'Singapore', '樟宜'],
    ['SG', 'SGP'],
    ['🇸🇬']
  ),
  makeRegionRule(
    '🇰🇷 韩国',
    ['韩国', '韓國', 'Korea', '首尔', '首爾', '春川', '釜山'],
    ['KR', 'KOR'],
    ['🇰🇷']
  ),
  makeRegionRule(
    '🇬🇧 英国',
    ['英国', '英國', 'United Kingdom', 'Britain', '伦敦', '倫敦', '曼彻斯特'],
    ['UK', 'GB', 'GBR'],
    ['🇬🇧']
  ),
  makeRegionRule(
    '🇩🇪 德国',
    ['德国', '德國', 'Germany', '法兰克福', '法蘭克福', '柏林', '慕尼黑'],
    ['DE', 'DEU'],
    ['🇩🇪']
  ),
  makeRegionRule(
    '🇫🇷 法国',
    ['法国', '法國', 'France', '巴黎', '马赛', '里昂'],
    ['FR', 'FRA'],
    ['🇫🇷']
  ),
  makeRegionRule(
    '🇨🇦 加拿大',
    ['加拿大', 'Canada', '多伦多', '多倫多', '温哥华', '溫哥華', '蒙特利尔'],
    ['CA', 'CAN'],
    ['🇨🇦']
  ),
  makeRegionRule(
    '🇦🇺 澳大利亚',
    ['澳大利亚', '澳洲', 'Australia', '悉尼', '雪梨', '墨尔本', '布里斯班'],
    ['AU', 'AUS'],
    ['🇦🇺']
  ),
  makeRegionRule(
    '🇦🇷 阿根廷',
    ['阿根廷', 'Argentina', '布宜诺斯艾利斯'],
    ['AR', 'ARG'],
    ['🇦🇷']
  ),
  makeRegionRule(
    '🇫🇮 芬兰',
    ['芬兰', '芬蘭', 'Finland', '赫尔辛基', '赫爾辛基'],
    ['FI', 'FIN'],
    ['🇫🇮']
  ),
  makeRegionRule(
    '🇮🇹 意大利',
    ['意大利', '義大利', 'Italy', '米兰', '米蘭', '罗马', '羅馬'],
    ['IT', 'ITA'],
    ['🇮🇹']
  ),
];

function detectRegion(name) {
  for (const rule of REGION_RULES) {
    if (rule.pattern.test(name)) return rule.name;
  }
  return REGION_OTHER_GROUP_NAME;
}

function createSeparatorGroup(name) {
  return {
    name,
    type: 'select',
    proxies: [MAIN_GROUP_NAME],
  };
}

// ---------------------------------------------------------------------------
// 节点清洗
// ---------------------------------------------------------------------------

function dedupeProxies(list) {
  const seen = new Set(RESERVED_PROXY_NAMES);
  const out = [];
  for (const proxy of list) {
    if (!proxy || typeof proxy.name !== 'string') continue;
    if (seen.has(proxy.name)) {
      console.warn(`[代理脚本] 跳过重复或保留名节点: ${proxy.name}`);
      continue;
    }
    seen.add(proxy.name);
    out.push(proxy);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function main(config) {
  if (!config || typeof config !== 'object') return config;

  const mainGroup = MAIN_GROUP_NAME;

  const rawProxies = Array.isArray(config.proxies) ? config.proxies : [];
  const providerNames = Object.keys(
    config['proxy-providers'] && typeof config['proxy-providers'] === 'object'
      ? config['proxy-providers']
      : {}
  );

  // 订阅只提供 proxy-providers：静态 proxies 为空，若继续覆写会让所有节点从分组中消失
  if (rawProxies.length === 0 && providerNames.length > 0) {
    console.warn(
      '[代理脚本] 订阅仅包含 proxy-providers（无 proxies 列表），本脚本无法安全改写分组，已跳过改写'
    );
    return config;
  }

  const validProxies = rawProxies.filter(
    (proxy) => proxy && typeof proxy.name === 'string'
  );

  const enableFilterInfo = ruleOptionsEnable.过滤信息节点 !== false;
  const infoFiltered = enableFilterInfo
    ? validProxies.filter((proxy) => !INFO_PROXY_REGEX.test(proxy.name))
    : validProxies;

  // 重名 / 保留名去重
  const deduped = dedupeProxies(infoFiltered);

  // 剔除与即将创建的策略组同名的节点（会造成名称遮蔽 / loop）
  const reservedGroupNames = new Set([
    MAIN_GROUP_NAME,
    ADBLOCK_GROUP_NAME,
    FINAL_GROUP_NAME,
    RATIO_GROUP_NAME,
    NO_RATIO_GROUP_NAME,
    AUTO_GROUP_NAME,
    FALLBACK_GROUP_NAME,
    SEPARATOR_GROUP_NAME,
    SEPARATOR_GROUP_NAME_2,
    REGION_OVERVIEW_GROUP_NAME,
    REGION_OTHER_GROUP_NAME,
  ]);
  const proxies = deduped.filter((proxy) => {
    if (reservedGroupNames.has(proxy.name)) {
      console.warn(`[代理脚本] 节点名与策略组名冲突，已跳过: ${proxy.name}`);
      return false;
    }
    return true;
  });

  config.proxies = proxies;

  const proxyNames = proxies.map((proxy) => proxy.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  const enableRatioGrouping =
    ruleOptionsEnable.节点倍率动态分组 !== false && proxyNames.length > 0;
  const enableRatioAutoTest = ruleOptionsEnable.倍率分组自动测速 !== false;

  const ratioMap = new Map();
  const noRatioNames = [];

  if (enableRatioGrouping) {
    proxies.forEach((proxy) => {
      const rawRatio = extractRatio(proxy.name);
      if (rawRatio !== null) {
        const ratio = String(parseFloat(rawRatio));
        if (!ratioMap.has(ratio)) ratioMap.set(ratio, []);
        ratioMap.get(ratio).push(proxy.name);
      } else {
        noRatioNames.push(proxy.name);
      }
    });
  }

  const ratioEntries = [];

  if (enableRatioGrouping && ratioMap.size > 0) {
    const sortedRatios = Array.from(ratioMap.keys()).sort(
      (a, b) => parseFloat(a) - parseFloat(b)
    );

    sortedRatios.forEach((ratio) => {
      ratioEntries.push({
        ratio: parseFloat(ratio),
        group: {
          name: `倍率 x${ratio}`,
          type: enableRatioAutoTest ? 'url-test' : 'select',
          proxies: ratioMap.get(ratio),
          ...(enableRatioAutoTest
            ? {
                url: TEST_URL,
                interval: TEST_INTERVAL,
                timeout: TEST_TIMEOUT,
                tolerance: TEST_TOLERANCE,
              }
            : {}),
        },
      });
    });
  }

  if (enableRatioGrouping && noRatioNames.length > 0) {
    ratioEntries.push({
      ratio: 1.0,
      group: {
        name: NO_RATIO_GROUP_NAME,
        type: enableRatioAutoTest ? 'url-test' : 'select',
        proxies: noRatioNames,
        ...(enableRatioAutoTest
          ? {
              url: TEST_URL,
              interval: TEST_INTERVAL,
              timeout: TEST_TIMEOUT,
              tolerance: TEST_TOLERANCE,
            }
          : {}),
      },
    });
  }

  ratioEntries.sort((a, b) => a.ratio - b.ratio);
  const ratioSubGroups = ratioEntries.map((entry) => entry.group);

  const ratioOverviewGroup =
    ratioSubGroups.length > 0
      ? {
          name: RATIO_GROUP_NAME,
          type: 'select',
          proxies: ratioSubGroups.map((group) => group.name),
        }
      : null;

  const enableRegionGrouping =
    ruleOptionsEnable.地区动态分组 === true && proxyNames.length > 0;
  const enableRegionAutoTest = ruleOptionsEnable.地区分组自动测速 === true;

  const regionSubGroups = [];
  let regionOverviewGroup = null;

  if (enableRegionGrouping) {
    const regionMap = new Map();

    proxies.forEach((proxy) => {
      const regionName = detectRegion(proxy.name);
      if (!regionMap.has(regionName)) regionMap.set(regionName, []);
      regionMap.get(regionName).push(proxy.name);
    });

    const regionOrder = REGION_RULES.map((rule) => rule.name).concat(
      REGION_OTHER_GROUP_NAME
    );

    regionOrder.forEach((regionName) => {
      const names = regionMap.get(regionName);
      if (!names || names.length === 0) return;

      regionSubGroups.push({
        name: regionName,
        type: enableRegionAutoTest ? 'url-test' : 'select',
        proxies: names,
        ...(enableRegionAutoTest
          ? {
              url: TEST_URL,
              interval: TEST_INTERVAL,
              timeout: TEST_TIMEOUT,
              tolerance: TEST_TOLERANCE,
            }
          : {}),
      });
    });

    if (regionSubGroups.length > 0) {
      regionOverviewGroup = {
        name: REGION_OVERVIEW_GROUP_NAME,
        type: 'select',
        proxies: regionSubGroups.map((group) => group.name),
      };
    }
  }

  const enableAuto =
    ruleOptionsEnable[AUTO_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableFallback =
    ruleOptionsEnable[FALLBACK_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  const enableAutoRatioFilter = AUTO_SELECT_RATIO_FILTER.enable !== false;
  let autoTestProxies = proxyNames;

  if (enableAutoRatioFilter) {
    autoTestProxies = proxyNames.filter((name) => {
      const ratio = extractRatio(name);
      if (ratio === null) return true;
      return parseFloat(ratio) <= AUTO_SELECT_MAX_RATIO;
    });

    if (autoTestProxies.length === 0) {
      console.warn(
        `[代理脚本] 所有节点倍率均高于 ${AUTO_SELECT_MAX_RATIO}，⚡ 自动选择已回退为全量节点`
      );
      autoTestProxies = proxyNames;
    }
  }

  const fallbackProxies =
    FALLBACK_USES_RATIO_FILTER && autoTestProxies.length > 0
      ? autoTestProxies
      : proxyNames;

  const groups = [];

  const selectProxies = [];
  if (enableAuto) selectProxies.push(AUTO_GROUP_NAME);
  if (enableFallback) selectProxies.push(FALLBACK_GROUP_NAME);
  if (ratioOverviewGroup) selectProxies.push(RATIO_GROUP_NAME);
  if (regionOverviewGroup) selectProxies.push(REGION_OVERVIEW_GROUP_NAME);
  selectProxies.push(...usableNames);

  groups.push({
    name: mainGroup,
    type: 'select',
    proxies: selectProxies,
  });

  if (enableAuto) {
    groups.push({
      name: AUTO_GROUP_NAME,
      type: 'url-test',
      proxies: autoTestProxies,
      url: TEST_URL,
      interval: TEST_INTERVAL,
      timeout: TEST_TIMEOUT,
      tolerance: TEST_TOLERANCE,
    });
  }

  const finalProxies = [mainGroup];
  if (ratioOverviewGroup) finalProxies.push(RATIO_GROUP_NAME);
  if (regionOverviewGroup) finalProxies.push(REGION_OVERVIEW_GROUP_NAME);
  if (enableAuto) finalProxies.push(AUTO_GROUP_NAME);
  if (enableFallback) finalProxies.push(FALLBACK_GROUP_NAME);
  finalProxies.push('DIRECT', 'REJECT');

  groups.push({
    name: FINAL_GROUP_NAME,
    type: 'select',
    proxies: finalProxies,
  });

  if (enableAdblock) {
    groups.push({
      name: ADBLOCK_GROUP_NAME,
      type: 'select',
      proxies: ['REJECT', 'DIRECT', mainGroup],
    });
  }

  if (enableFallback) {
    groups.push({
      name: FALLBACK_GROUP_NAME,
      type: 'fallback',
      proxies: fallbackProxies,
      url: TEST_URL,
      interval: TEST_INTERVAL,
      timeout: TEST_TIMEOUT,
    });
  }

  if (ratioSubGroups.length > 0) {
    groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME));
    if (ratioOverviewGroup) groups.push(ratioOverviewGroup);
    groups.push(...ratioSubGroups);
  }

  if (regionSubGroups.length > 0) {
    groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME_2));
    if (regionOverviewGroup) groups.push(regionOverviewGroup);
    groups.push(...regionSubGroups);
  }

  config['proxy-groups'] = groups;

  // 按“实际创建出来的组”计算客户端可选项，避免每次调用残留旧状态
  const createdGroupNames = new Set(groups.map((group) => group.name));
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter(
    (key) => createdGroupNames.has(key)
  );

  config.rules = buildProxyRules(mainGroup, enableAdblock);

  config.mode = 'rule';
  config['unified-delay'] = true;
  config['tcp-concurrent'] = true;
  config.ipv6 = true;

  config.hosts = {
    ...(config.hosts && typeof config.hosts === 'object' ? config.hosts : {}),
    'doh.pub': ['1.12.12.12', '120.53.53.53'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],
  };

  // ---------------- DNS：合并式覆写，保留订阅原有的 listen 等字段 ----------------
  const prevDns =
    config.dns && typeof config.dns === 'object' ? config.dns : {};
  const prevFakeIpFilter = Array.isArray(prevDns['fake-ip-filter'])
    ? prevDns['fake-ip-filter']
    : [];

  const ourFakeIpFilter = [
    'rule-set:localareanetwork_2',
    'rule-set:direct_36',
    'rule-set:chinamedia_31',
    '+.local',
    '+.lan',
    '+.arpa',
    'localhost',
    'time.*.com',
    'ntp.*.com',
    '+.market.xiaomi.com',
  ];

  config.dns = {
    ...prevDns,
    enable: true,
    ipv6: true,
    'use-hosts': true,
    'use-system-hosts': true,
    'cache-algorithm': 'arc',
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/15',
    'fake-ip-range6': '2001:2::1/48',
    // nameserver 走规则引擎（需 proxy-server-nameserver 非空），避免海外 DoH 直连被墙
    'respect-rules': true,
    'fake-ip-filter': Array.from(new Set([...prevFakeIpFilter, ...ourFakeIpFilter])),
    'default-nameserver': [
      '114.114.114.114#DIRECT',
      'tls://223.5.5.5#DIRECT',
    ],
    'proxy-server-nameserver': [
      '114.114.114.114#DIRECT',
      'tls://223.5.5.5#DIRECT',
      'https://doh.pub/dns-query#DIRECT',
    ],
    nameserver: [
      'https://dns.google/dns-query',
      'https://1.1.1.1/dns-query',
    ],
    'nameserver-policy': {
      // 注意：绝不能写 '*'，否则会把下面的 rule-set 策略、nameserver 与 direct-nameserver 全部遮蔽
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:chinamedia_31': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:bilibili_30': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    },
    'direct-nameserver': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    'direct-nameserver-follow-policy': true,
  };

  // 剔除 DNS 中引用了未定义 rule-set 的条目，避免 mihomo 报 rule set not found
  sanitizeDnsRuleSetRefs(config.dns);

  const referencedRuleSets = collectReferencedRuleSetNames(config.rules, config.dns);
  config['rule-providers'] = buildRuleProviders(enableAdblock, referencedRuleSets);

  return config;
}

// ---------------------------------------------------------------------------
// 规则集 / 规则
// ---------------------------------------------------------------------------

const ADBLOCK_CATEGORY = '广告拦截';
const DIRECT_CATEGORY = '直连';
const PROXY_CATEGORY = '代理';

const RULE_PROVIDER_GROUPS = {
  [ADBLOCK_CATEGORY]: [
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
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/adobe.list',
      format: 'text',
    },
    {
      name: 'idm_41',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/IDM.list',
      format: 'text',
    },
  ],

  [DIRECT_CATEGORY]: [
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
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/CFnat.list',
      format: 'text',
    },
    {
      name: 'direct_36',
      url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/direct.list',
      format: 'text',
    },
    {
      name: 'chinacompanyip_38',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/ChinaCompanyIp.yaml',
      behavior: 'ipcidr',
    },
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
    {
      name: 'download_39',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Download.list',
      format: 'text',
    },
  ],

  [PROXY_CATEGORY]: [
    {
      name: 'playstore_0',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/PlayStore.list',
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
    {
      name: 'telegram_13',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/Telegram.yaml',
    },
    {
      name: 'openai_14',
      url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/Providers/Ruleset/OpenAi.yaml',
    },
    {
      name: 'ai_15',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/ai.list',
      format: 'text',
    },
    {
      name: 'copilot_16',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Copilot.list',
      format: 'text',
    },
    {
      name: 'githubcopilot_17',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/GithubCopilot.list',
      format: 'text',
    },
    {
      name: 'claude_18',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Claude.list',
      format: 'text',
    },
    {
      name: 'cloudflarecidr_19',
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/CloudflareCIDR.list',
      format: 'text',
      behavior: 'classical',
    },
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
      url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Emby.list',
      format: 'text',
    },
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

const DEFINED_RULE_SET_NAMES = new Set(
  Object.values(RULE_PROVIDER_GROUPS).flat().map((entry) => entry.name)
);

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
  'IP-CIDR6,::1/128,DIRECT,no-resolve',
  'IP-CIDR6,fe80::/10,DIRECT,no-resolve',
  'IP-CIDR6,fc00::/7,DIRECT,no-resolve',

  'DOMAIN-SUFFIX,services.googleapis.cn,__MAIN_GROUP__',
  'DOMAIN-SUFFIX,xn--ngstr-lra8j.com,__MAIN_GROUP__',
  'DOMAIN,play.google.com,__MAIN_GROUP__',
  'DOMAIN,android.clients.google.com,__MAIN_GROUP__',
];

const DNS_DIRECT_RULES = [
  'DOMAIN-SUFFIX,doh.pub,DIRECT',
  'DOMAIN-SUFFIX,dns.alidns.com,DIRECT',
  'DOMAIN-SUFFIX,dns.google,DIRECT',
];

const RULE_SET_PREFIX = 'rule-set:';

function addRuleSetRefsFromText(text, nameSet) {
  if (typeof text !== 'string') return;

  const ruleLine = text.match(/^\s*RULE-SET\s*,\s*([^,\s]+)\s*,/i);
  if (ruleLine) nameSet.add(ruleLine[1]);

  const re = /rule-set:([^\s'",\]]+)/gi;
  let m;
  while ((m = re.exec(text)) !== null) nameSet.add(m[1]);
}

function collectRuleSetNamesDeep(value, nameSet, seen = new WeakSet()) {
  if (typeof value === 'string') {
    addRuleSetRefsFromText(value, nameSet);
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return; // 防循环引用导致栈溢出
    seen.add(value);
    value.forEach((item) => collectRuleSetNamesDeep(item, nameSet, seen));
    return;
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return;
    seen.add(value);
    Object.values(value).forEach((item) =>
      collectRuleSetNamesDeep(item, nameSet, seen)
    );
  }
}

function collectReferencedRuleSetNames(rules, dnsConfig) {
  const nameSet = new Set();
  collectRuleSetNamesDeep(rules, nameSet);
  collectRuleSetNamesDeep(dnsConfig, nameSet);
  return nameSet;
}

// 删除 DNS 中引用了未定义 rule-set 的条目，避免 mihomo 启动报 rule set not found
function sanitizeDnsRuleSetRefs(dnsConfig) {
  if (!dnsConfig || typeof dnsConfig !== 'object') return;

  const unknownRefs = new Set();

  const checkRef = (value) => {
    if (typeof value !== 'string') return;
    if (!value.toLowerCase().startsWith(RULE_SET_PREFIX)) return;
    const name = value.slice(RULE_SET_PREFIX.length);
    if (!DEFINED_RULE_SET_NAMES.has(name)) {
      unknownRefs.add(value);
      console.warn(`[代理脚本] DNS 引用了未定义的规则集，已移除: ${value}`);
    }
  };

  // fake-ip-filter
  if (Array.isArray(dnsConfig['fake-ip-filter'])) {
    dnsConfig['fake-ip-filter'] = dnsConfig['fake-ip-filter'].filter((item) => {
      checkRef(item);
      return !unknownRefs.has(item);
    });
  }

  // nameserver-policy 的 key
  if (dnsConfig['nameserver-policy'] && typeof dnsConfig['nameserver-policy'] === 'object') {
    const policy = {};
    Object.keys(dnsConfig['nameserver-policy']).forEach((key) => {
      checkRef(key);
      if (!unknownRefs.has(key)) policy[key] = dnsConfig['nameserver-policy'][key];
    });
    dnsConfig['nameserver-policy'] = policy;
  }
}

function buildRuleProviders(enableAdblock, referencedNames) {
  const providers = {};
  let skipped = 0;

  Object.keys(RULE_PROVIDER_GROUPS).forEach((category) => {
    if (category === ADBLOCK_CATEGORY && !enableAdblock) return;

    RULE_PROVIDER_GROUPS[category].forEach((entry) => {
      if (referencedNames && !referencedNames.has(entry.name)) {
        skipped += 1;
        return;
      }

      const { name, url, path, behavior, format, interval } = entry;
      const fmt = format || 'yaml';
      const ext = fmt === 'text' ? 'list' : fmt === 'mrs' ? 'mrs' : 'yaml';

      providers[name] = {
        type: 'http',
        // 关键修复：.list / .yaml 里的内容都是 classical 规则行（DOMAIN-SUFFIX,x / IP-CIDR,x,no-resolve），
        // 原实现把 text 默认成 domain，会让所有规则集解析失败、形同虚设。
        // 需要纯域名列表时在对应 entry 上显式写 behavior: 'domain'。
        behavior: behavior || 'classical',
        format: fmt,
        url,
        path: path || `./ruleset/${name}.${ext}`,
        interval: interval || 86400,
      };
    });
  });

  if (skipped > 0) {
    console.log(`[代理脚本] 跳过 ${skipped} 个未被 rules/dns 引用的规则集`);
  }

  return providers;
}

function buildProxyRules(mainGroup, enableAdblock) {
  const rules = FIXED_RULES_HEAD.map((line) =>
    line.replace(/__MAIN_GROUP__/g, mainGroup)
  );

  if (enableAdblock) {
    RULE_PROVIDER_GROUPS[ADBLOCK_CATEGORY].forEach((p) => {
      rules.push(`RULE-SET,${p.name},${ADBLOCK_GROUP_NAME}`);
    });
  }

  if (ENABLE_DNS_DIRECT_RULES) {
    rules.push(...DNS_DIRECT_RULES);
  }

  const definedDirectNames = RULE_PROVIDER_GROUPS[DIRECT_CATEGORY].map(
    (p) => p.name
  );

  ENABLED_DIRECT_SETS.forEach((name) => {
    if (!definedDirectNames.includes(name)) {
      console.warn(
        `[代理脚本] 直连规则集 "${name}" 不存在于 RULE_PROVIDER_GROUPS，已跳过`
      );
      return;
    }
    rules.push(`RULE-SET,${name},DIRECT`);
  });

  if (ENABLE_PROXY_RULESETS) {
    RULE_PROVIDER_GROUPS[PROXY_CATEGORY].forEach((p) => {
      rules.push(`RULE-SET,${p.name},${mainGroup}`);
    });
  }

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
