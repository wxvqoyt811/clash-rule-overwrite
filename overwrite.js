/* ============================================================================
 * 西瓜的脚本.js

 * DNS：内置 DNS 服务，国内 阿里DNS / 海外 Cloudflare DNS
 * ========================================================================== */

/* ============================================================================
 * ① 节点测速参数（⚡ 自动选择 / 故障转移 / 倍率分组 / 地区分组 共用）
 * ========================================================================== */

// 测速请求地址：返回 HTTP 204 的空页面，只测“连通性 + 延迟”，几乎不耗流量
const TEST_URL = 'http://www.gstatic.com/generate_204';

// 单次测速超时（毫秒）：超过这个时间没响应就判定该节点不可用
const TEST_TIMEOUT = 2000;

// 自动测速周期（秒）：7200 = 每 2 小时重新对所有节点测速一次
const TEST_INTERVAL = 7200;

// 切换容差（毫秒）：新节点的延迟要比当前节点低出这个值才切换；0 = 只要更快就切
const TEST_TOLERANCE = 0;

/* ============================================================================
 * ② 自动选择 / 故障转移 / 规则集开关
 * ========================================================================== */

// ⚡ 自动选择 与 故障转移 的“倍率过滤”设置
const AUTO_SELECT_RATIO_FILTER = {
  enable: true,   // true = 启用倍率过滤（倍率超标的节点不参与自动选择）
  maxRatio: 2,    // 倍率上限：节点名里解析出倍率 > 2 的节点不进入 ⚡ 自动选择 候选列表
};

// 故障转移（fallback）是否沿用倍率过滤后的节点列表
const FALLBACK_USES_RATIO_FILTER = true;

// 是否启用“走代理”类规则集（六扇门里 target:'proxy' 的那些）
const ENABLE_PROXY_RULESETS = true;

// 给 Bettbox / 部分客户端提供的兼容字段，一般不动
const Compatible_With_Bettbox = { ruleOptionsEnable: true };

/* ============================================================================
 * ③ 核心策略组名称
 * ========================================================================== */

// 主代理组：所有“走代理”的规则最终都指向它
const MAIN_GROUP_NAME = '🚀 节点选择';

// 广告拦截组：广告/净化类规则集指向它，默认选 REJECT
const ADBLOCK_GROUP_NAME = '🚫 广告拦截';

// 兜底组：规则全部没命中时走它（第一项是 🚀 节点选择，等于默认代理）
const FINAL_GROUP_NAME = '🐟 漏网之鱼';

/* ============================================================================
 * ④ 节点分组名称
 * ========================================================================== */

// 倍率分组的总开关组
const RATIO_GROUP_NAME = '📊 节点倍率';

// 节点名里没有倍率信息时，归到这个子组
const NO_RATIO_GROUP_NAME = '无标识 x1';

// 自动测速组（url-test）
const AUTO_GROUP_NAME = '⚡ 自动选择';

// 故障转移组（fallback）
const FALLBACK_GROUP_NAME = '故障转移';

/* ============================================================================
 * ⑤ 分隔符 / 地区分组名称
 * ========================================================================== */

// “——倍率——”分隔项（点它等于切回 🚀 节点选择）
const SEPARATOR_GROUP_NAME = '——倍率——';

// “——国家——”分隔项
const SEPARATOR_GROUP_NAME_2 = '——国家——';

// 地区分组总开关组
const REGION_OVERVIEW_GROUP_NAME = '🌍 地区选择';

// 识别不出国家时，归到这个子组
const REGION_OTHER_GROUP_NAME = '🌐 其他';

/* ============================================================================
 * ⑥ 功能开关总表
 * ========================================================================== */

const ruleOptionsEnable = {
  [AUTO_GROUP_NAME]: true,      // ⚡ 自动选择 组：true = 创建
  [FALLBACK_GROUP_NAME]: false, // 故障转移 组：true = 创建

  广告拦截: true,               // true = 生成广告规则集并指向 🚫 广告拦截；false = 不拦截
  过滤信息节点: false,          // true = 过滤「剩余流量/距离下次重置剩余/套餐到期」等假节点

  节点倍率动态分组: true,       // true = 按倍率（x1 / x2 / x3…）自动拆子组
  倍率分组自动测速: true,       // true = 子组用 url-test；false = select 手动选

  地区动态分组: false,          // true = 按国家/地区拆子组
  地区分组自动测速: false,      // true = 地区子组用 url-test
};

/* ============================================================================
 * ⑦ 倍率上限容错值 / ⑧ 节点名识别
 * ========================================================================== */

// 取 maxRatio 并校验，非法则兜底为 2
const AUTO_SELECT_MAX_RATIO =
  Number.isFinite(AUTO_SELECT_RATIO_FILTER.maxRatio) &&
  AUTO_SELECT_RATIO_FILTER.maxRatio > 0
    ? AUTO_SELECT_RATIO_FILTER.maxRatio
    : 2;

// 识别“信息节点”的正则
const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

// 保留名列表：内核内置特殊策略，节点不能用同名
const RESERVED_PROXY_NAMES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'COMPATIBLE',
  'PASS',
  'PASS-RULE',
  'GLOBAL',
]);

/* ============================================================================
 * ⑨ 手动直连域名规则集（最高优先级，每 1 小时更新）
 * ========================================================================== */

const MANUAL_DIRECT_RULE_SET = {
  name: 'manual_direct',        // 规则集名，rules 里用 RULE-SET,manual_direct,DIRECT 引用
  url: 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/direct-domains.txt', // 纯域名列表，+. 前缀=DOMAIN-SUFFIX
  path: './ruleset/manual_direct.txt', // 本地缓存路径
  interval: 3600,                      // 更新间隔（秒）：1 小时
};

/* ============================================================================
 * ⑩ 工具函数
 * ========================================================================== */

/* 从节点名里解析倍率：支持「x2 / 2x / ×2 / 2倍」，兼容全角数字 */
function extractRatio(name) {
  if (typeof name !== 'string') return null;
  const n = name.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/．/g, '.');
  let m = n.match(/(?:^|[^A-Za-z0-9])(?:[xX×*Ｘｘ])\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9])/);
  if (m) return m[1];
  m = n.match(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(?:[xX×*Ｘｘ])(?![A-Za-z0-9])/);
  if (m) return m[1];
  m = n.match(/(\d+(?:\.\d+)?)\s*倍/);
  return m ? m[1] : null;
}

/* 地区识别规则表：[组名, 关键词, 国家码, 旗帜] → 编译成正则 */
const REGION_RULES = [
  ['🇺🇸 美国', ['美国', '美國', 'United States', '洛杉矶', '圣何塞', '西雅图', '纽约', '达拉斯', '芝加哥', '迈阿密', '硅谷', '凤凰城'], ['US', 'USA'], ['🇺🇸']],
  ['🇭🇰 香港', ['香港', 'Hong Kong', 'HongKong', '深港'], ['HK', 'HKG'], ['🇭🇰']],
  ['🇲🇴 澳门', ['澳门', '澳門', 'Macau', 'Macao', '氹仔', '路环'], ['MO', 'MAC'], ['🇲🇴']],
  ['🇹🇼 台湾', ['台湾', '台灣', 'Taiwan', '台北', '新北', '台中', '高雄'], ['TW', 'TWN'], ['🇹🇼']],
  ['🇯🇵 日本', ['日本', 'Japan', '东京', '東京', '大阪', '埼玉', '名古屋', '福冈'], ['JP', 'JPN'], ['🇯🇵']],
  ['🇸🇬 新加坡', ['新加坡', '狮城', 'Singapore', '樟宜'], ['SG', 'SGP'], ['🇸🇬']],
  ['🇰🇷 韩国', ['韩国', '韓國', 'Korea', '首尔', '首爾', '春川', '釜山'], ['KR', 'KOR'], ['🇰🇷']],
  ['🇬🇧 英国', ['英国', '英國', 'United Kingdom', 'Britain', '伦敦', '倫敦', '曼彻斯特'], ['UK', 'GB', 'GBR'], ['🇬🇧']],
  ['🇩🇪 德国', ['德国', '德國', 'Germany', '法兰克福', '法蘭克福', '柏林', '慕尼黑'], ['DE', 'DEU'], ['🇩🇪']],
  ['🇫🇷 法国', ['法国', '法國', 'France', '巴黎', '马赛', '里昂'], ['FR', 'FRA'], ['🇫🇷']],
  ['🇨🇦 加拿大', ['加拿大', 'Canada', '多伦多', '多倫多', '温哥华', '溫哥華', '蒙特利尔'], ['CA', 'CAN'], ['🇨🇦']],
  ['🇦🇺 澳大利亚', ['澳大利亚', '澳洲', 'Australia', '悉尼', '雪梨', '墨尔本', '布里斯班'], ['AU', 'AUS'], ['🇦🇺']],
  ['🇦🇷 阿根廷', ['阿根廷', 'Argentina', '布宜诺斯艾利斯'], ['AR', 'ARG'], ['🇦🇷']],
  ['🇫🇮 芬兰', ['芬兰', '芬蘭', 'Finland', '赫尔辛基', '赫爾辛基'], ['FI', 'FIN'], ['🇫🇮']],
  ['🇮🇹 意大利', ['意大利', '義大利', 'Italy', '米兰', '米蘭', '罗马', '羅馬'], ['IT', 'ITA'], ['🇮🇹']],
].map(([name, words, codes, flags]) => ({
  name,
  pattern: new RegExp([words.join('|'), flags.join('|'), `(?:^|[^A-Za-z])(?:${codes.join('|')})(?=\\d|[^A-Za-z]|$)`].join('|'), 'i'),
}));

/* 按节点名判断所属地区 */
function detectRegion(name) {
  for (const r of REGION_RULES) if (r.pattern.test(name)) return r.name;
  return REGION_OTHER_GROUP_NAME;
}

/* 分组内快速取值：没有就建空数组 */
function pushTo(map, key, value) {
  (map.get(key) || map.set(key, []).get(key)).push(value);
}

/* 节点去重 + 过滤保留名节点 */
function dedupeProxies(list) {
  const seen = new Set(RESERVED_PROXY_NAMES), out = [];
  for (const p of list) {
    if (!p || typeof p.name !== 'string') continue;
    if (seen.has(p.name)) { console.warn(`[代理脚本] 跳过重复或保留名节点: ${p.name}`); continue; }
    seen.add(p.name);
    out.push(p);
  }
  return out;
}

/* 生成测速组：url-test 自动带测速参数，select 不带 */
const mkTestGroup = (name, proxies, type) => ({
  name,
  type,
  proxies,
  ...(type === 'url-test' ? { url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE } : {}),
});

/* 分隔组：点它等于切回 🚀 节点选择 */
const createSeparatorGroup = (name) => ({ name, type: 'select', proxies: [MAIN_GROUP_NAME] });

/* ============================================================================
 * ⑪ 内置 DNS 服务（国内 阿里DNS / 海外 Cloudflare DNS）
 * ========================================================================== */

function applyDns(config) {
  // 国内 DNS（阿里）：IPv4 + IPv6 + DoH + DoT
  const CN_DNS = ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1', 'https://dns.alidns.com/dns-query', 'tls://dns.alidns.com'];

  // 海外 DNS（Cloudflare）：DoH + DoT，走代理出口
  const OVERSEAS_DNS = [
    `https://cloudflare-dns.com/dns-query#${MAIN_GROUP_NAME}`,
    `tls://one.one.one.one#${MAIN_GROUP_NAME}`,
    `tls://1dot1dot1dot1.cloudflare-dns.com#${MAIN_GROUP_NAME}`,
  ];

  const prev = config.dns && typeof config.dns === 'object' ? config.dns : {};
  const prevFilter = Array.isArray(prev['fake-ip-filter']) ? prev['fake-ip-filter'] : [];

  // DNS 服务器域名静态解析，避免解析 DNS 服务器自身时死循环
  config.hosts = {
    ...(config.hosts && typeof config.hosts === 'object' ? config.hosts : {}),
    'dns.alidns.com': ['223.5.5.5', '223.6.6.6'],
    'cloudflare-dns.com': ['1.1.1.1', '1.0.0.1'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],
  };

  config.dns = {
    ...prev,
    enable: true,                  // 开启内置 DNS
    listen: '0.0.0.0:1053',        // 内置 DNS 监听地址
    ipv6: true,                    // 解析/返回 IPv6
    'use-hosts': true,
    'use-system-hosts': true,
    'cache-algorithm': 'arc',

    'enhanced-mode': 'fake-ip',            // fake-ip 模式，防 DNS 污染
    'fake-ip-range': '198.18.0.1/15',      // fake-ip IPv4 段
    'fake-ip-range6': '2001:2::1/48',      // fake-ip IPv6 段
    'respect-rules': true,                 // DNS 查询也按 rules 分流（配合 #策略）

    // fake-ip 白名单：这些域名不做 fake-ip，直接给真实 IP
    'fake-ip-filter': Array.from(new Set([...prevFilter, 'rule-set:localareanetwork_2', 'rule-set:direct_36', 'rule-set:chinamedia_31', '+.local', '+.lan', '+.arpa', 'localhost', 'time.*.com', 'ntp.*.com', '+.market.xiaomi.com'])),

    // 引导 DNS（解析 DNS 服务器域名自身，只能是纯 IP）
    'default-nameserver': ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1'],

    // 解析代理节点域名
    'proxy-server-nameserver': CN_DNS,

    // 走 DIRECT 的域名
    'direct-nameserver': CN_DNS,
    'direct-nameserver-follow-policy': true,

    // 默认（境外）DNS
    nameserver: OVERSEAS_DNS,

    // 按规则集分流 DNS：局域网 / 国内直连 / 国内媒体 / 哔哩哔哩 用国内 DNS
    'nameserver-policy': {
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': CN_DNS,
      'rule-set:chinamedia_31': CN_DNS,
      'rule-set:bilibili_30': CN_DNS,
    },
  };

  sanitizeDnsRuleSetRefs(config.dns);
  return config;
}

/* ============================================================================
 * ⑫ 主流程
 * ========================================================================== */

function main(config) {
  if (!config || typeof config !== 'object') return config;
  const mainGroup = MAIN_GROUP_NAME;

  /* ---- 1. 节点清洗 ---- */
  const raw = Array.isArray(config.proxies) ? config.proxies : [];
  const provNames = Object.keys(config['proxy-providers'] && typeof config['proxy-providers'] === 'object' ? config['proxy-providers'] : {});
  // 只有 proxy-providers、没有 proxies 列表时无法安全重写分组，直接放过
  if (raw.length === 0 && provNames.length > 0) {
    console.warn('[代理脚本] 订阅仅包含 proxy-providers（无 proxies 列表），本脚本无法安全改写分组，已跳过改写');
    return config;
  }

  const valid = raw.filter((p) => p && typeof p.name === 'string');
  const filtered = ruleOptionsEnable.过滤信息节点 !== false ? valid.filter((p) => !INFO_PROXY_REGEX.test(p.name)) : valid;

  // 与策略组同名的节点会被剔除，避免内核报重复名
  const reserved = new Set([MAIN_GROUP_NAME, ADBLOCK_GROUP_NAME, FINAL_GROUP_NAME, RATIO_GROUP_NAME, NO_RATIO_GROUP_NAME, AUTO_GROUP_NAME, FALLBACK_GROUP_NAME, SEPARATOR_GROUP_NAME, SEPARATOR_GROUP_NAME_2, REGION_OVERVIEW_GROUP_NAME, REGION_OTHER_GROUP_NAME]);
  const proxies = dedupeProxies(filtered).filter((p) => {
    if (!reserved.has(p.name)) return true;
    console.warn(`[代理脚本] 节点名与策略组名冲突，已跳过: ${p.name}`);
    return false;
  });
  config.proxies = proxies;

  const proxyNames = proxies.map((p) => p.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  /* ---- 2. 倍率分组 ---- */
  const enableRatio = ruleOptionsEnable.节点倍率动态分组 !== false && proxyNames.length > 0;
  const ratioType = ruleOptionsEnable.倍率分组自动测速 !== false ? 'url-test' : 'select';
  const ratioMap = new Map(), noRatioNames = [];

  if (enableRatio) {
    proxies.forEach((p) => {
      const r = extractRatio(p.name);
      if (r === null) noRatioNames.push(p.name);
      else pushTo(ratioMap, String(parseFloat(r)), p.name);
    });
  }

  const ratioEntries = [];
  if (enableRatio) {
    Array.from(ratioMap.keys()).forEach((k) => ratioEntries.push({ r: parseFloat(k), g: mkTestGroup(`倍率 x${k}`, ratioMap.get(k), ratioType) }));
    // 无倍率节点按 1 倍处理，排在 1 倍位置
    if (noRatioNames.length > 0) ratioEntries.push({ r: 1, g: mkTestGroup(NO_RATIO_GROUP_NAME, noRatioNames, ratioType) });
    ratioEntries.sort((a, b) => a.r - b.r);
  }
  const ratioSubGroups = ratioEntries.map((e) => e.g);
  const ratioOverviewGroup = ratioSubGroups.length > 0 ? { name: RATIO_GROUP_NAME, type: 'select', proxies: ratioSubGroups.map((g) => g.name) } : null;

  /* ---- 3. 地区分组 ---- */
  const enableRegion = ruleOptionsEnable.地区动态分组 === true && proxyNames.length > 0;
  const regionType = ruleOptionsEnable.地区分组自动测速 === true ? 'url-test' : 'select';
  const regionSubGroups = [];
  let regionOverviewGroup = null;

  if (enableRegion) {
    const rMap = new Map();
    proxies.forEach((p) => pushTo(rMap, detectRegion(p.name), p.name));
    // 按 REGION_RULES 顺序输出，最后补上「🌐 其他」
    REGION_RULES.map((r) => r.name).concat(REGION_OTHER_GROUP_NAME).forEach((rn) => {
      const names = rMap.get(rn);
      if (names && names.length > 0) regionSubGroups.push(mkTestGroup(rn, names, regionType));
    });
    if (regionSubGroups.length > 0) regionOverviewGroup = { name: REGION_OVERVIEW_GROUP_NAME, type: 'select', proxies: regionSubGroups.map((g) => g.name) };
  }

  /* ---- 4. 自动选择 / 故障转移 ---- */
  const enableAuto = ruleOptionsEnable[AUTO_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableFallback = ruleOptionsEnable[FALLBACK_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  // ⚡ 自动选择 候选节点（按倍率上限过滤）
  let autoTestProxies = proxyNames;
  if (AUTO_SELECT_RATIO_FILTER.enable !== false) {
    autoTestProxies = proxyNames.filter((n) => { const r = extractRatio(n); return r === null || parseFloat(r) <= AUTO_SELECT_MAX_RATIO; });
    // 全被过滤掉时兜底用全量节点，避免组为空
    if (autoTestProxies.length === 0) {
      console.warn(`[代理脚本] 所有节点倍率均高于 ${AUTO_SELECT_MAX_RATIO}，⚡ 自动选择已回退为全量节点`);
      autoTestProxies = proxyNames;
    }
  }
  const fallbackProxies = FALLBACK_USES_RATIO_FILTER && autoTestProxies.length > 0 ? autoTestProxies : proxyNames;

  /* ---- 5. 组装策略组 ---- */
  const groups = [];

  // 🚀 节点选择：自动选择 / 故障转移 / 倍率总组 / 地区总组 / 所有节点
  groups.push({
    name: mainGroup,
    type: 'select',
    proxies: [enableAuto && AUTO_GROUP_NAME, enableFallback && FALLBACK_GROUP_NAME, ratioOverviewGroup && RATIO_GROUP_NAME, regionOverviewGroup && REGION_OVERVIEW_GROUP_NAME, ...usableNames].filter(Boolean),
  });

  // ⚡ 自动选择：url-test，自动挑延迟最低的节点
  if (enableAuto) groups.push({ name: AUTO_GROUP_NAME, type: 'url-test', proxies: autoTestProxies, url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE });

  // 🐟 漏网之鱼：兜底组，第一项是 🚀 节点选择（=默认代理）
  groups.push({
    name: FINAL_GROUP_NAME,
    type: 'select',
    proxies: [mainGroup, ratioOverviewGroup && RATIO_GROUP_NAME, regionOverviewGroup && REGION_OVERVIEW_GROUP_NAME, enableAuto && AUTO_GROUP_NAME, enableFallback && FALLBACK_GROUP_NAME, 'DIRECT', 'REJECT'].filter(Boolean),
  });

  // 🚫 广告拦截：默认 REJECT，可切 DIRECT 或 🚀 节点选择
  if (enableAdblock) groups.push({ name: ADBLOCK_GROUP_NAME, type: 'select', proxies: ['REJECT', 'DIRECT', mainGroup] });

  // 故障转移：按顺序用第一个可用节点，挂了自动换下一个
  if (enableFallback) groups.push({ name: FALLBACK_GROUP_NAME, type: 'fallback', proxies: fallbackProxies, url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT });

  // 倍率分组：分隔项 + 总组 + 各倍率子组
  if (ratioSubGroups.length > 0) groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME), ...(ratioOverviewGroup ? [ratioOverviewGroup] : []), ...ratioSubGroups);

  // 地区分组：分隔项 + 总组 + 各国家/地区子组
  if (regionSubGroups.length > 0) groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME_2), ...(regionOverviewGroup ? [regionOverviewGroup] : []), ...regionSubGroups);

  config['proxy-groups'] = groups;

  // 告诉兼容层：哪些策略组开关确实生成了组
  const created = new Set(groups.map((g) => g.name));
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter((k) => created.has(k));

  /* ---- 6. 规则 + 基础配置 + 内置 DNS ---- */
  config.rules = buildProxyRules(mainGroup, enableAdblock);

  config.mode = 'rule';
  config['unified-delay'] = true;
  config['tcp-concurrent'] = true;
  config.ipv6 = true;

  applyDns(config); // ← 内置 DNS 服务（国内阿里 / 海外 Cloudflare）

  // 只保留规则/DNS 真正引用到的 rule-provider，避免无谓下载
  config['rule-providers'] = buildRuleProviders(enableAdblock, collectReferencedRuleSetNames(config.rules, config.dns));

  return config;
}

/* ============================================================================

 * ----------------------------------------------------------------------------
 * target  : 'direct' → DIRECT（仅 全球直连 / 国内媒体 / 哔哩哔哩 三组）
 *           'proxy'  → 🚀 节点选择（其余全部走代理）
 *           'reject' → 🚫 广告拦截（受 ruleOptionsEnable.广告拦截 控制）
 * format  : 'text' = 裸文本 .list；缺省 = yaml
 * behavior: 'ipcidr' = 纯 IP 段；缺省 = classical
 * ========================================================================== */

const RULE_SET_LIST = [
  { name: 'playstore_0',        target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/PlayStore.list',        format: 'text' },
  { name: 'cfnat_1',            target: 'direct', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/CFnat.list',            format: 'text' },
  { name: 'localareanetwork_2', target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/LocalAreaNetwork.list',       format: 'text' },
  { name: 'unban_3',            target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/UnBan.list',                  format: 'text' },
  { name: 'banad_4',            target: 'reject', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanAD.list',                  format: 'text' },
  { name: 'banprogramad_5',     target: 'reject', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanProgramAD.list',           format: 'text' },
  { name: 'googlefcm_6',        target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/GoogleFCM.yaml' },
  { name: 'googlecn_7',         target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/GoogleCN.yaml' },
  { name: 'steamcn_8',          target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/SteamCN.yaml' },
  { name: 'bing_9',             target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bing.yaml' },
  { name: 'onedrive_10',        target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/OneDrive.yaml' },
  { name: 'microsoft_11',       target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Microsoft.yaml' },
  { name: 'apple_12',           target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Apple.yaml' },
  { name: 'telegram_13',        target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Telegram.yaml' },
  { name: 'openai_14',          target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/OpenAi.yaml' },
  { name: 'ai_15',              target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/ai.list',             format: 'text' },
  { name: 'copilot_16',         target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Copilot.list',                    format: 'text' },
  { name: 'githubcopilot_17',   target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/GithubCopilot.list',              format: 'text' },
  { name: 'claude_18',          target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Claude.list',                     format: 'text' },
  { name: 'cloudflarecidr_19',  target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/CloudflareCIDR.list',             format: 'text' },
  { name: 'neteasemusic_20',    target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/NetEaseMusic.yaml' },
  { name: 'epic_21',            target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Epic.yaml' },
  { name: 'origin_22',          target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Origin.yaml' },
  { name: 'sony_23',            target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Sony.yaml' },
  { name: 'steam_24',           target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Steam.yaml' },
  { name: 'nintendo_25',        target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Nintendo.yaml' },
  { name: 'youtube_26',         target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/YouTube.yaml' },
  { name: 'netflix_27',         target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Netflix.yaml' },
  { name: 'bahamut_28',         target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bahamut.yaml' },
  { name: 'bilibilihmt_29',     target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/BilibiliHMT.yaml' },
  { name: 'bilibili_30',        target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bilibili.yaml' },
  { name: 'chinamedia_31',      target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaMedia.list',             format: 'text' },
  { name: 'proxymedia_32',      target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ProxyMedia.list',             format: 'text' },
  { name: 'emby_33',            target: 'proxy',  url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Emby.list',                       format: 'text' },
  { name: 'proxygfwlist_34',    target: 'proxy',  url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/ProxyGFWlist.yaml' },
  { name: 'proxy_35',           target: 'proxy',  url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/proxy.list',               format: 'text' },
  { name: 'direct_36',          target: 'direct', url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/direct.list',              format: 'text' },
  { name: 'chinadomain_37',     target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaDomain.list',             format: 'text' },
  { name: 'chinacompanyip_38',  target: 'direct', behavior: 'ipcidr', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/ChinaCompanyIp.yaml' },
  { name: 'download_39',        target: 'direct', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Download.list',                format: 'text' },
  { name: 'adobe_40',           target: 'reject', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/adobe.list',  format: 'text' },
  { name: 'idm_41',             target: 'reject', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/IDM.list',    format: 'text' },
];

// 已定义的规则集名集合（用于校验 DNS 里 rule-set:xxx 是否合法）
const DEFINED_RULE_SET_NAMES = new Set(RULE_SET_LIST.map((e) => e.name));
// rule-set 引用前缀
const RULE_SET_PREFIX = 'rule-set:';

/* ============================================================================
 * ⑭ 规则集引用收集 / DNS 清洗
 * ========================================================================== */

/* 从文本里提取 rule-set 名（支持 RULE-SET,xxx,组 和 rule-set:xxx） */
function addRuleSetRefsFromText(text, nameSet) {
  if (typeof text !== 'string') return;
  const m = text.match(/^\s*RULE-SET\s*,\s*([^,\s]+)\s*,/i);
  if (m) nameSet.add(m[1]);
  const re = /rule-set:([^\s'",\]]+)/gi;
  let x;
  while ((x = re.exec(text)) !== null) nameSet.add(x[1]);
}

/* 递归遍历任意结构，收集所有 rule-set 名 */
function collectRuleSetNamesDeep(value, nameSet, seen = new WeakSet()) {
  if (typeof value === 'string') return addRuleSetRefsFromText(value, nameSet);
  if (Array.isArray(value)) {
    if (seen.has(value)) return;
    seen.add(value);
    return value.forEach((i) => collectRuleSetNamesDeep(i, nameSet, seen));
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return;
    seen.add(value);
    Object.values(value).forEach((i) => collectRuleSetNamesDeep(i, nameSet, seen));
  }
}

/* 收集 rules + dns 中引用的全部规则集名 */
function collectReferencedRuleSetNames(rules, dnsConfig) {
  const nameSet = new Set();
  collectRuleSetNamesDeep(rules, nameSet);
  collectRuleSetNamesDeep(dnsConfig, nameSet);
  return nameSet;
}

/* 清理 DNS 里引用了但未定义的规则集，防止内核启动报错 */
function sanitizeDnsRuleSetRefs(dnsConfig) {
  if (!dnsConfig || typeof dnsConfig !== 'object') return;
  const unknown = new Set();

  const check = (v) => {
    if (typeof v !== 'string' || !v.toLowerCase().startsWith(RULE_SET_PREFIX)) return;
    const n = v.slice(RULE_SET_PREFIX.length);
    if (!DEFINED_RULE_SET_NAMES.has(n)) {
      unknown.add(v);
      console.warn(`[代理脚本] DNS 引用了未定义的规则集，已移除: ${v}`);
    }
  };

  if (Array.isArray(dnsConfig['fake-ip-filter'])) {
    dnsConfig['fake-ip-filter'] = dnsConfig['fake-ip-filter'].filter((i) => (check(i), !unknown.has(i)));
  }
  if (dnsConfig['nameserver-policy'] && typeof dnsConfig['nameserver-policy'] === 'object') {
    const policy = {};
    Object.keys(dnsConfig['nameserver-policy']).forEach((k) => {
      check(k);
      if (!unknown.has(k)) policy[k] = dnsConfig['nameserver-policy'][k];
    });
    dnsConfig['nameserver-policy'] = policy;
  }
}

/* ============================================================================
 * ⑮ 构建 rule-providers 与规则
 * ========================================================================== */

function buildRuleProviders(enableAdblock, referencedNames) {
  // manual_direct 始终加入（behavior=domain、format=text）
  const providers = {
    [MANUAL_DIRECT_RULE_SET.name]: {
      type: 'http',
      behavior: 'domain',
      format: 'text',
      url: MANUAL_DIRECT_RULE_SET.url,
      path: MANUAL_DIRECT_RULE_SET.path,
      interval: MANUAL_DIRECT_RULE_SET.interval,
    },
  };

  let skipped = 0;
  RULE_SET_LIST.forEach((e) => {
    // 广告拦截关闭 / 代理规则集关闭 / 未被引用 → 不生成
    if (e.target === 'reject' && !enableAdblock) return;
    if (e.target === 'proxy' && !ENABLE_PROXY_RULESETS) return void (skipped += 1);
    if (referencedNames && referencedNames.size > 0 && !referencedNames.has(e.name)) return void (skipped += 1);

    const fmt = e.format || 'yaml';
    const ext = fmt === 'text' ? 'list' : fmt === 'mrs' ? 'mrs' : 'yaml';
    providers[e.name] = {
      type: 'http',
      behavior: e.behavior || 'classical',
      format: fmt,
      url: e.url,
      path: `./ruleset/${e.name}.${ext}`,
      interval: 86400, // 六扇门规则集统一 24 小时更新
    };
  });

  if (skipped > 0) console.log(`[代理脚本] 跳过 ${skipped} 个未被 rules/dns 引用的规则集`);
  return providers;
}

/* 规则出口映射：根据 target 决定落到哪个策略组 */
function ruleTargetOf(e, mainGroup) {
  return e.target === 'proxy' ? mainGroup : e.target === 'reject' ? ADBLOCK_GROUP_NAME : 'DIRECT';
}

/* 规则列表：manual_direct 直连 → 六扇门规则集 → MATCH 兜底 */
function buildProxyRules(mainGroup, enableAdblock) {
  const rules = [`RULE-SET,${MANUAL_DIRECT_RULE_SET.name},DIRECT`];
  RULE_SET_LIST.forEach((e) => {
    if (e.target === 'proxy' && !ENABLE_PROXY_RULESETS) return;
    if (e.target === 'reject' && !enableAdblock) return;
    rules.push(`RULE-SET,${e.name},${ruleTargetOf(e, mainGroup)}`);
  });
  rules.push(`MATCH,${FINAL_GROUP_NAME}`);
  return rules;
}

/* ============================================================================
 * ⑯ 导出
 * ========================================================================== */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { main, Compatible_With_Bettbox, ruleOptionsEnable };
}
