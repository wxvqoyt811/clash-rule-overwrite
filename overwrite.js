/**
 * 代理分流覆写脚本
 *
 * 组顺序：
 *   🚀 节点选择 -> ⚡ 自动选择 -> 🐟 漏网之鱼 -> 🚫 广告拦截
 *   -> 🛟 故障转移 -> ——倍率—— -> 📊 节点倍率 -> 倍率子组
 *   ->（启用地区分组时）——国家—— -> 🌍 地区选择 -> 地区子组
 *
 * 说明：
 * - 倍率动态分组默认开启，地区动态分组默认关闭。
 * - 倍率分组、地区分组可分别设置是否启用自动测速。
 * - 地区子组只包含节点，不包含 DIRECT / REJECT。
 * - Clash 不允许空 proxies、不允许同名组：
 *   分割组用主组占位；第二个分割组加 ② 区分。
 *
 * ★ 以下两项只在脚本里改，App 的「自定义规则开关」中不再显示：
 *   1. 测速链接 / 超时 / 间隔 / 容差   -> 见下方「自动测速统一配置」
 *   2. ⚡ 自动选择 的倍率过滤开关与上限 -> 见 AUTO_SELECT_RATIO_FILTER
 *
 * ── 本次修复摘要 ────────────────────────────────────────────
 * [Bug1] text 格式规则集 behavior 默认改为 domain
 *        （CloudflareCIDR.list 显式设为 classical）
 * [Bug2] 删除 nameserver-policy 的 '*': 'system'
 *        未命中规则的域名改走 nameserver
 * [Bug3] 倍率分组 key 数值归一化
 *        x1 / x1.0 / x1.00 合并为同一个「倍率 x1」组
 * [清理] 移除 geolocation-!cn 规则集（源地址不可用），
 *        国外域名兜底改由 GEOIP,CN,DIRECT + MATCH,🐟 漏网之鱼 承担
 * [修复] DNS 不再走代理节点
 *        nameserver 去掉 #${mainGroup}，地址保持 1.1.1.1 /
 *        https://dns.google/dns-query 不变，默认本机直连；
 *        其余 DNS 配置保持原样。
 * [优化] 参考 AIsouler/MyClash 的 DNS 设计：
 *        1. nameserver-policy 增加 '*': 'system' 兜底，
 *           常规域名解析走系统 DNS，不走代理，地址仍保留原样；
 *        2. 增加 hosts 映射 doh.pub / dns.google，
 *           避免 DoH 服务器域名解析自举；
 *        3. CloudflareCIDR.list 的 behavior 改为 classical，
 *           修复 invalid Ipcidr 刷屏。
 * [修复] fake-ip-filter 移除 classical 类型的规则集引用：
 *        bilibili_30 / googlefcm_6 是 YAML/classical，
 *        fake-ip-filter 仅支持 domain 规则集，移除后不再报
 *        "provider is Classical, only matching it contain domain rule"。
 * [分流] 精简分流规则：
 *        中国域名 / 中国 IP / 本地内网 / DNS 直连，
 *        其余域名全部走 🐟 漏网之鱼 分组（默认代理）。
 * ───────────────────────────────────────────────────────────
 */

// ============================================================
// 自动测速统一配置（所有自动测速组共用，直接改本文件，不在 App 显示）
// ============================================================
const TEST_URL = 'http://www.gstatic.com/generate_204'; // 测速链接
const TEST_TIMEOUT = 2000;   // 测速超时（毫秒）
const TEST_INTERVAL = 7200;  // 测速间隔（秒）
const TEST_TOLERANCE = 0;  // 延迟容差（毫秒）：新节点需快出该值才会被切换，避免频繁换 IP

// ⚡ 自动选择 的倍率过滤（只在脚本里改，App 里不显示）
const AUTO_SELECT_RATIO_FILTER = {
  enable: true, // 是否启用倍率过滤
  maxRatio: 2,  // 允许收录的最大倍率，超过该值的节点不进入 ⚡ 自动选择
};

const Compatible_With_Bettbox = { ruleOptionsEnable: true };

const MAIN_GROUP_NAME = '🚀 节点选择';
const ADBLOCK_GROUP_NAME = '🚫 广告拦截';
const FINAL_GROUP_NAME = '🐟 漏网之鱼';
const RATIO_GROUP_NAME = '📊 节点倍率';
const NO_RATIO_GROUP_NAME = '无标识 x1';
const AUTO_GROUP_NAME = '⚡ 自动选择';
const FALLBACK_GROUP_NAME = '🛟 故障转移';

const SEPARATOR_GROUP_NAME = '——倍率——';
const SEPARATOR_GROUP_NAME_2 = '——国家——';
const REGION_OVERVIEW_GROUP_NAME = '🌍 地区选择';
const REGION_OTHER_GROUP_NAME = '🌐 其他';

/**
 * 自定义规则开关（键的顺序 = 客户端里的显示顺序）
 *
 * 1. ⚡ 自动选择              默认开
 * 2. 🛟 故障转移（策略组）    默认关
 * 3. 广告拦截                默认开
 * 4. 过滤信息节点             默认关（false = 保留订阅信息节点）
 * 5. 节点倍率动态分组         默认开
 * 6. 倍率分组自动测速         默认开
 * 7. 地区动态分组             默认关
 * 8. 地区分组自动测速         默认关
 *
 * 注：倍率过滤相关（自动选择倍率过滤 / 选择节点倍率）已不在 App 显示，
 *     需要调整请修改文件顶部的 AUTO_SELECT_RATIO_FILTER。
 */
const ruleOptionsEnable = {
  [AUTO_GROUP_NAME]: true,
  [FALLBACK_GROUP_NAME]: false,

  广告拦截: true,

  过滤信息节点: false, // true=移除订阅信息节点；false=保留

  节点倍率动态分组: true,
  倍率分组自动测速: true,

  地区动态分组: false,
  地区分组自动测速: false,
};

/**
 * ⚡ 自动选择 允许收录的最大倍率。
 * 非法值（NaN / 0 / 负数）一律回落到 2 倍。
 */
const AUTO_SELECT_MAX_RATIO =
  Number.isFinite(AUTO_SELECT_RATIO_FILTER.maxRatio) &&
  AUTO_SELECT_RATIO_FILTER.maxRatio > 0
    ? AUTO_SELECT_RATIO_FILTER.maxRatio
    : 2;

const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

/**
 * 从节点名称中提取倍率。
 * 支持：x0.1 / X1.0 / ×0.1 / *0.1 / 0.1x / 1.0X / 0.1倍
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

// ===== 地区识别 =====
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
    '🇭🇰 香港',
    ['香港', 'Hong Kong', 'HongKong', '深港'],
    ['HK', 'HKG'],
    ['🇭🇰']
  ),
  makeRegionRule(
    '🇹🇼 台湾',
    ['台湾', '台灣', 'Taiwan', '台北', '新北', '台中', '高雄'],
    ['TW', 'TWN'],
    ['🇹🇼']
  ),
  makeRegionRule(
    '🇯🇵 日本',
    ['日本', 'Japan', '东京', '東京', '大阪'],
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
    '🇰🇷 韩国',
    ['韩国', '韓國', 'Korea', '首尔', '首爾', '春川'],
    ['KR', 'KOR'],
    ['🇰🇷']
  ),
  makeRegionRule(
    '🇬🇧 英国',
    ['英国', '英國', 'United Kingdom', 'Britain', '伦敦', '倫敦'],
    ['UK', 'GB', 'GBR'],
    ['🇬🇧']
  ),
  makeRegionRule(
    '🇩🇪 德国',
    ['德国', '德國', 'Germany', '法兰克福', '法蘭克福'],
    ['DE', 'DEU'],
    ['🇩🇪']
  ),
  makeRegionRule(
    '🇫🇷 法国',
    ['法国', '法國', 'France', '巴黎', '马赛'],
    ['FR', 'FRA'],
    ['🇫🇷']
  ),
  makeRegionRule(
    '🇳🇱 荷兰',
    ['荷兰', '荷蘭', 'Netherlands', '阿姆斯特丹'],
    ['NL', 'NLD'],
    ['🇳🇱']
  ),
  makeRegionRule(
    '🇷🇺 俄罗斯',
    ['俄罗斯', '俄羅斯', 'Russia', '莫斯科', '圣彼得堡'],
    ['RU', 'RUS'],
    ['🇷🇺']
  ),
  makeRegionRule(
    '🇨🇦 加拿大',
    ['加拿大', 'Canada', '多伦多', '多倫多', '温哥华', '溫哥華', '蒙特利尔'],
    ['CA', 'CAN'],
    ['🇨🇦']
  ),
  makeRegionRule(
    '🇦🇺 澳大利亚',
    ['澳大利亚', '澳洲', 'Australia', '悉尼', '雪梨', '墨尔本'],
    ['AU', 'AUS'],
    ['🇦🇺']
  ),
  makeRegionRule(
    '🇲🇾 马来西亚',
    ['马来西亚', '馬來西亞', 'Malaysia', '吉隆坡'],
    ['MY', 'MYS'],
    ['🇲🇾']
  ),
  makeRegionRule(
    '🇹🇭 泰国',
    ['泰国', '泰國', 'Thailand', '曼谷'],
    ['TH', 'THA'],
    ['🇹🇭']
  ),
  makeRegionRule(
    '🇻🇳 越南',
    ['越南', 'Vietnam', '胡志明', '河内'],
    ['VN', 'VNM'],
    ['🇻🇳']
  ),
  makeRegionRule(
    '🇵🇭 菲律宾',
    ['菲律宾', '菲律賓', 'Philippines', '马尼拉', '馬尼拉'],
    ['PH', 'PHL'],
    ['🇵🇭']
  ),
  makeRegionRule(
    '🇮🇳 印度',
    ['印度', 'India', '孟买', '孟買'],
    ['IN', 'IND'],
    ['🇮🇳']
  ),
  makeRegionRule(
    '🇹🇷 土耳其',
    ['土耳其', 'Turkey', 'Türkiye', '伊斯坦布尔'],
    ['TR', 'TUR'],
    ['🇹🇷']
  ),
  makeRegionRule(
    '🇧🇷 巴西',
    ['巴西', 'Brazil', '圣保罗', '聖保羅'],
    ['BR', 'BRA'],
    ['🇧🇷']
  ),
  makeRegionRule(
    '🇦🇷 阿根廷',
    ['阿根廷', 'Argentina', '布宜诺斯艾利斯'],
    ['AR', 'ARG'],
    ['🇦🇷']
  ),
  makeRegionRule(
    '🇿🇦 南非',
    ['南非', 'South Africa', '约翰内斯堡'],
    ['ZA', 'ZAF'],
    ['🇿🇦']
  ),
  makeRegionRule(
    '🇦🇪 阿联酋',
    ['阿联酋', '阿聯酋', 'United Arab Emirates', 'Dubai', '迪拜'],
    ['AE', 'ARE'],
    ['🇦🇪']
  ),
  makeRegionRule(
    '🇮🇱 以色列',
    ['以色列', 'Israel', '特拉维夫'],
    ['IL', 'ISR'],
    ['🇮🇱']
  ),
  makeRegionRule(
    '🇨🇭 瑞士',
    ['瑞士', 'Switzerland', '苏黎世'],
    ['CH', 'CHE'],
    ['🇨🇭']
  ),
  makeRegionRule(
    '🇸🇪 瑞典',
    ['瑞典', 'Sweden', '斯德哥尔摩'],
    ['SE', 'SWE'],
    ['🇸🇪']
  ),
  makeRegionRule(
    '🇵🇱 波兰',
    ['波兰', '波蘭', 'Poland', '华沙'],
    ['PL', 'POL'],
    ['🇵🇱']
  ),
  makeRegionRule(
    '🇺🇦 乌克兰',
    ['乌克兰', '烏克蘭', 'Ukraine', '基辅'],
    ['UA', 'UKR'],
    ['🇺🇦']
  ),
];

function detectRegion(name) {
  for (const rule of REGION_RULES) {
    if (rule.pattern.test(name)) return rule.name;
  }
  return REGION_OTHER_GROUP_NAME;
}

/**
 * 分割组只用于 UI 分隔。
 * Clash 不允许空 proxies，这里用主组占位；规则不会引用分割组。
 */
function createSeparatorGroup(name) {
  return {
    name,
    type: 'select',
    proxies: [MAIN_GROUP_NAME],
  };
}

function main(config) {
  if (!config || typeof config !== 'object') return config;

  const mainGroup = MAIN_GROUP_NAME;

  // 只有真实策略组才出现在 Bettbox 的策略组开关中（主组已固定，不再提供开关）
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter(
    (key) => key === AUTO_GROUP_NAME || key === FALLBACK_GROUP_NAME
  );

  const rawProxies = Array.isArray(config.proxies) ? config.proxies : [];

  const validProxies = rawProxies.filter(
    (proxy) => proxy && typeof proxy.name === 'string'
  );

  const enableFilterInfo = ruleOptionsEnable.过滤信息节点 === true;
  const proxies = enableFilterInfo
    ? validProxies.filter((proxy) => !INFO_PROXY_REGEX.test(proxy.name))
    : validProxies;

  config.proxies = proxies;

  const proxyNames = proxies.map((proxy) => proxy.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  // ===== 倍率动态分组 =====
  const enableRatioGrouping =
    ruleOptionsEnable.节点倍率动态分组 !== false && proxyNames.length > 0;
  const enableRatioAutoTest = ruleOptionsEnable.倍率分组自动测速 !== false;

  const ratioMap = new Map();
  const noRatioNames = [];

  if (enableRatioGrouping) {
    proxies.forEach((proxy) => {
      const rawRatio = extractRatio(proxy.name);
      if (rawRatio !== null) {
        // [Bug3] 数值归一化：x1 / x1.0 / x1.00 统一成 "1"，避免同一倍率拆成多个组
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

  // ===== 地区动态分组 =====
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

  // ===== 其他开关 =====
  const enableAuto =
    ruleOptionsEnable[AUTO_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableFallback =
    ruleOptionsEnable[FALLBACK_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  // 倍率过滤：由文件顶部的 AUTO_SELECT_RATIO_FILTER 控制（App 不显示）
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

  const groups = [];

  // 1) 主策略组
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

  // 2) 自动选择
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

  // 3) 漏网之鱼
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

  // 4) 广告拦截
  if (enableAdblock) {
    groups.push({
      name: ADBLOCK_GROUP_NAME,
      type: 'select',
      proxies: ['REJECT', 'DIRECT', mainGroup],
    });
  }

  // 5) 故障转移
  if (enableFallback) {
    groups.push({
      name: FALLBACK_GROUP_NAME,
      type: 'fallback',
      proxies: proxyNames,
      url: TEST_URL,
      interval: TEST_INTERVAL,
      timeout: TEST_TIMEOUT,
    });
  }

  // 6) 倍率动态组：分割 -> 📊 节点倍率 -> 倍率子组
  if (ratioSubGroups.length > 0) {
    groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME));
    if (ratioOverviewGroup) groups.push(ratioOverviewGroup);
    groups.push(...ratioSubGroups);
  }

  // 7) 地区动态组：仅在启用「地区动态分组」时显示；分割 -> 🌍 地区选择 -> 地区子组
  if (regionSubGroups.length > 0) {
    groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME_2));
    if (regionOverviewGroup) groups.push(regionOverviewGroup);
    groups.push(...regionSubGroups);
  }

  config['proxy-groups'] = groups;

  config['rule-providers'] = buildRuleProviders(enableAdblock);
  config.rules = buildProxyRules(mainGroup);

  config.mode = 'rule';
  config['unified-delay'] = true;
  config['tcp-concurrent'] = true;
  config.ipv6 = true;

  // [优化] 借鉴 GitHub.js：给 DoH/DoT 服务器域名直接映射 IP，
  //        避免 default-nameserver 解析 doh.pub / dns.google 时自举。
  config.hosts = {
    ...(config.hosts && typeof config.hosts === 'object' ? config.hosts : {}),
    'doh.pub': ['1.12.12.12', '120.53.53.53'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],
  };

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
      // [修复] bilibili_30 / googlefcm_6 是 classical 规则集，
      //        fake-ip-filter 仅支持 domain 规则集，故移除，避免
      //        "provider is Classical, only matching it contain domain rule"。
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
    // [修复] 去掉 #${mainGroup}：DNS 地址保持不变，但不再经代理节点请求，
    //        nameserver 不带代理后缀时 Mihomo 默认走本机直连。
    nameserver: [
      '1.1.1.1',
      'https://dns.google/dns-query',
    ],
    'nameserver-policy': {
      // [优化] 借鉴 GitHub.js：'*': 'system' 兜底，
      //        常规域名用系统 DNS 解析，不走代理，
      //        避免国内直连 1.1.1.1 / dns.google 不通导致解析超时；
      //        下面更具体的规则集策略优先级高于 '*'。
      '*': 'system',
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:chinamedia_31': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:bilibili_30': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    },
    'direct-nameserver': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    'direct-nameserver-follow-policy': true,
  };

  return config;
}

// ==================== 规则集分类 ====================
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

    // 已停用：ChinaDomain.list 含 googleapis.cn / Google Play 域名，
    // 会抢在 Play 代理规则前把下载流量直连。需要恢复时取消注释。
    // {
    //   name: 'chinadomain_37',
    //   url: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/ChinaDomain.list',
    //   format: 'text',
    // },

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
      // [Bug1] 该文件内容是 classical 规则（IP-CIDR,xxx,no-resolve），
      //        必须用 classical 解析；设为 ipcidr 会报 invalid Ipcidr。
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

// ==================== 固定规则 ====================
const FIXED_RULES_HEAD = [
  // 本地/内网直连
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

  // Google Play 必须抢在直连列表前走代理
  'DOMAIN-SUFFIX,services.googleapis.cn,__MAIN_GROUP__',
  'DOMAIN-SUFFIX,xn--ngstr-lra8j.com,__MAIN_GROUP__',
  'DOMAIN,play.google.com,__MAIN_GROUP__',
  'DOMAIN,android.clients.google.com,__MAIN_GROUP__',
];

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
        // [Bug1] text 格式默认按纯域名列表解析（domain）；yaml 仍用 classical。
        //        显式声明 behavior（如 classical / ipcidr）的条目优先。
        behavior: behavior || (fmt === 'text' ? 'domain' : 'classical'),
        format: fmt,
        url,
        path: path || `./ruleset/${name}.${ext}`,
        interval: interval || 86400,
      };
    });
  });

  return providers;
}

function buildProxyRules(mainGroup) {
  const rules = FIXED_RULES_HEAD.map((line) =>
    line.replace(/__MAIN_GROUP__/g, mainGroup)
  );

  // DNS 除外：DNS 服务器域名 / 地址直接直连，不走代理分流
  rules.push(
    'DOMAIN-SUFFIX,doh.pub,DIRECT',
    'DOMAIN-SUFFIX,dns.alidns.com,DIRECT',
    'DOMAIN-SUFFIX,dns.google,DIRECT',
    'IP-CIDR,1.1.1.1/32,DIRECT,no-resolve',
    'IP-CIDR,8.8.8.8/32,DIRECT,no-resolve',
    'IP-CIDR,8.8.4.4/32,DIRECT,no-resolve',
    'IP-CIDR,223.5.5.5/32,DIRECT,no-resolve',
    'IP-CIDR,119.29.29.29/32,DIRECT,no-resolve',
    'IP-CIDR,114.114.114.114/32,DIRECT,no-resolve'
  );

  // 内网域名直连
  rules.push('RULE-SET,localareanetwork_2,DIRECT');

  // 中国域名直连
  rules.push('RULE-SET,direct_36,DIRECT');
  rules.push('RULE-SET,chinamedia_31,DIRECT');
  rules.push('RULE-SET,bilibili_30,DIRECT');
  rules.push('RULE-SET,bilibilihmt_29,DIRECT');
  rules.push('RULE-SET,steamcn_8,DIRECT');

  // 中国公司 IP 直连
  rules.push('RULE-SET,chinacompanyip_38,DIRECT');

  // 中国 IP 直连
  rules.push('GEOIP,CN,DIRECT');

  // 规则集里没匹配到的域名，全部走漏网之鱼分组（默认选中主组，即代理）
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
