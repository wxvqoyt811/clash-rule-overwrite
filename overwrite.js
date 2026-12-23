/* ============================ 自定义设置 ============================ */

// 节点测速参数
const TEST_URL = 'http://www.gstatic.com/generate_204'; // 测速地址
const TEST_TIMEOUT = 2000;                              // 单次测速超时（毫秒）
const TEST_INTERVAL = 7200;                             // 测速周期（秒）
const TEST_TOLERANCE = 0;                               // 切换容差（毫秒）

// 自动选择 / 故障转移 倍率过滤
const AUTO_SELECT_RATIO_FILTER = {
  enable: true,  // 是否启用倍率过滤
  maxRatio: 2,   // 倍率上限，超过的不参与自动选择
};

// 故障转移是否沿用倍率过滤后的节点
const FALLBACK_USES_RATIO_FILTER = true;

// 自动测速节点数量上限（开关在 ruleOptionsEnable.自动测速数量限制）
// 开启限制时会从候选节点里【随机】抽取该数量
const AUTO_SELECT_MAX_NODES_SETTING = 10;

// 是否启用“走代理”类规则集
const ENABLE_PROXY_RULESETS = true;

// Bettbox 兼容字段
// 注意：变量名必须与客户端约定完全一致（Compatible_With_Bettbox，两个 t），
// 写错会导致客户端的「其他功能」自定义按钮全部不显示。
const Compatible_With_Bettbox = {
  ruleOptionsEnable: true,
  policyGroupOptions: [],
};

// 策略组名称
const MAIN_GROUP_NAME = '🚀 节点选择'; // 主代理出口
const ADBLOCK_GROUP_NAME = '🚫 广告拦截'; // 广告拦截
const FINAL_GROUP_NAME = '🐟 漏网之鱼'; // 兜底出口
const RATIO_GROUP_NAME = '📊 节点倍率'; // 倍率分组总组
const NO_RATIO_GROUP_NAME = '无标识 x1'; // 无倍率节点子组
const AUTO_GROUP_NAME = '⚡ 自动选择'; // 自动测速组
const FALLBACK_GROUP_NAME = '故障转移'; // 故障转移组
const SEPARATOR_GROUP_NAME = '——倍率——'; // 倍率分隔项
const SEPARATOR_GROUP_NAME_2 = '——国家——'; // 地区分隔项
const REGION_OVERVIEW_GROUP_NAME = '🌍 地区选择'; // 地区分组总组
const REGION_OTHER_GROUP_NAME = '🌐 其他'; // 识别不出地区的子组

// 功能开关（部分可在客户端直接切换）
const ruleOptionsEnable = {
  [AUTO_GROUP_NAME]: true,      // 创建 ⚡ 自动选择 组
  [FALLBACK_GROUP_NAME]: false, // 创建 故障转移 组
  自动测速数量限制: false,       // 随机抽取指定数量的节点测速（false = 测全部）
  广告拦截: true,               // 启用广告拦截规则集
  过滤信息节点: false,          // 过滤剩余流量/套餐到期等假节点
  节点倍率动态分组: true,       // 按倍率拆子组
  倍率分组自动测速: true,       // 倍率子组自动测速
  地区动态分组: false,          // 按地区拆子组
  地区分组自动测速: false,      // 地区子组自动测速
  'Google DNS': false,          // 开启后：代理请求的 DNS 解析使用 Google DNS
  'Cloudflare DNS': true,       // 开启后：代理请求的 DNS 解析使用 Cloudflare DNS
};

// 关键修复：客户端的「其他功能」自定义按钮列表 = ruleOptionsEnable 里全部布尔开关
// 不再按“策略组是否创建 / 白名单”过滤，避免按钮在某些组合下消失
const ALL_TOGGLE_KEYS = Object.keys(ruleOptionsEnable).filter(
  (k) => typeof ruleOptionsEnable[k] === 'boolean'
);
Compatible_With_Bettbox.policyGroupOptions = ALL_TOGGLE_KEYS.slice();

// 倍率上限容错值
const AUTO_SELECT_MAX_RATIO =
  Number.isFinite(AUTO_SELECT_RATIO_FILTER.maxRatio) && AUTO_SELECT_RATIO_FILTER.maxRatio > 0
    ? AUTO_SELECT_RATIO_FILTER.maxRatio
    : 2;

// 自动测速数量容错值
const AUTO_SELECT_MAX_NODES =
  Number.isFinite(AUTO_SELECT_MAX_NODES_SETTING) && AUTO_SELECT_MAX_NODES_SETTING > 0
    ? Math.floor(AUTO_SELECT_MAX_NODES_SETTING)
    : 200;

// 信息节点识别正则
const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

// 内核保留策略名，节点不能同名
const RESERVED_PROXY_NAMES = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'COMPATIBLE', 'PASS', 'PASS-RULE', 'GLOBAL']);

// 手动直连域名规则集（最高优先级，1 小时更新）
const MANUAL_DIRECT_RULE_SET = {
  name: 'manual_direct',
  url: 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/direct-domains.txt',
  path: './ruleset/manual_direct.txt',
  interval: 3600,
};

/* ============================ 工具函数 ============================ */

// 解析节点名里的倍率（x2 / 2x / 2倍）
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

// 地区识别规则表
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

// 按节点名识别地区
function detectRegion(name) {
  for (const r of REGION_RULES) if (r.pattern.test(name)) return r.name;
  return REGION_OTHER_GROUP_NAME;
}

// Map 分组收集
function pushTo(map, key, value) {
  (map.get(key) || map.set(key, []).get(key)).push(value);
}

// 节点去重与保留名过滤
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

// 生成测速组（url-test 自动带测速参数）
const mkTestGroup = (name, proxies, type) => ({
  name,
  type,
  proxies,
  ...(type === 'url-test' ? { url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE } : {}),
});

// 分隔组
const createSeparatorGroup = (name) => ({ name, type: 'select', proxies: [MAIN_GROUP_NAME] });

/* ============================ 内置 DNS ============================ */

// 海外 DNS 提供方定义（按开关自由组合）
const DNS_PROVIDER_GOOGLE = {
  DOH: 'https://dns.google/dns-query', // DoH
  DOT: 'tls://dns.google',             // DoT
};

const DNS_PROVIDER_CLOUDFLARE = {
  DOH: 'https://cloudflare-dns.com/dns-query',
  DOT: ['tls://one.one.one.one', 'tls://1dot1dot1dot1.cloudflare-dns.com'],
};

// 给 DNS 服务器附加代理出口（respect-rules 下走主代理组）
const withMainProxy = (server) => `${server}#${MAIN_GROUP_NAME}`;

// 按开关生成海外 DNS 列表（仅 DoH / DoT）
function buildOverseasDns() {
  const servers = [];
  const useGoogle = ruleOptionsEnable['Google DNS'] === true;
  const useCloudflare = ruleOptionsEnable['Cloudflare DNS'] !== false;
  const hasAny = useGoogle || useCloudflare;
  const effectiveGoogle = hasAny ? useGoogle : false;
  const effectiveCloudflare = hasAny ? useCloudflare : true;

  // 两个开关都关闭时，回退为 Cloudflare DNS，避免没有可用海外 DNS
  if (!hasAny) {
    console.warn('[代理脚本] Google DNS 与 Cloudflare DNS 均已关闭，海外 DNS 已回退为 Cloudflare DNS');
  }

  if (effectiveGoogle) {
    servers.push(
      withMainProxy(DNS_PROVIDER_GOOGLE.DOH),
      withMainProxy(DNS_PROVIDER_GOOGLE.DOT)
    );
  }

  if (effectiveCloudflare) {
    servers.push(
      withMainProxy(DNS_PROVIDER_CLOUDFLARE.DOH),
      ...DNS_PROVIDER_CLOUDFLARE.DOT.map(withMainProxy)
    );
  }

  return Array.from(new Set(servers));
}

// DNS 覆写：国内 阿里DNS / 海外 Google或Cloudflare DNS（由开关决定）
function applyDns(config) {
  const CN_DNS = ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1', 'https://dns.alidns.com/dns-query', 'tls://dns.alidns.com'];
  const OVERSEAS_DNS = buildOverseasDns();

  const prev = config.dns && typeof config.dns === 'object' ? config.dns : {};
  const prevFilter = Array.isArray(prev['fake-ip-filter']) ? prev['fake-ip-filter'] : [];

  // DNS 服务器域名静态解析
  config.hosts = {
    ...(config.hosts && typeof config.hosts === 'object' ? config.hosts : {}),
    'dns.alidns.com': ['223.5.5.5', '223.6.6.6'],
    'cloudflare-dns.com': ['1.1.1.1', '1.0.0.1'],
    'one.one.one.one': ['1.1.1.1', '1.0.0.1'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],
  };

  config.dns = {
    ...prev,
    enable: true,
    ipv6: true,
    'use-hosts': true,
    'use-system-hosts': true,
    'cache-algorithm': 'arc',
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/15',
    'fake-ip-range6': 'fc00::/18',
    'respect-rules': true,
    'fake-ip-filter': Array.from(
      new Set([
        ...prevFilter,
        `rule-set:${MANUAL_DIRECT_RULE_SET.name}`,
        'rule-set:localareanetwork_2',
        'rule-set:direct_36',
        'rule-set:chinamedia_31',
        '+.local', '+.lan', '+.arpa', 'localhost',
        'time.*.com', 'ntp.*.com', '+.market.xiaomi.com',
      ])
    ),
    'default-nameserver': ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1'],
    'proxy-server-nameserver': CN_DNS,
    'direct-nameserver': CN_DNS,
    'direct-nameserver-follow-policy': true,
    nameserver: OVERSEAS_DNS,
    'nameserver-policy': {
      [`rule-set:${MANUAL_DIRECT_RULE_SET.name}`]: CN_DNS,
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': CN_DNS,
      'rule-set:chinamedia_31': CN_DNS,
      'rule-set:bilibili_30': CN_DNS,
    },
  };

  sanitizeDnsRuleSetRefs(config.dns);
  return config;
}

/* ============================ 主流程 ============================ */

function main(config) {
  if (!config || typeof config !== 'object') return config;
  const mainGroup = MAIN_GROUP_NAME;

  /* ---- 节点清洗 ---- */
  const raw = Array.isArray(config.proxies) ? config.proxies : [];
  const provNames = Object.keys(config['proxy-providers'] && typeof config['proxy-providers'] === 'object' ? config['proxy-providers'] : {});
  if (raw.length === 0 && provNames.length > 0) {
    console.warn('[代理脚本] 订阅仅包含 proxy-providers（无 proxies 列表），本脚本无法安全改写分组，已跳过改写');
    Compatible_With_Bettbox.policyGroupOptions = ALL_TOGGLE_KEYS.slice();
    return config;
  }

  const valid = raw.filter((p) => p && typeof p.name === 'string');
  const filtered = ruleOptionsEnable.过滤信息节点 !== false ? valid.filter((p) => !INFO_PROXY_REGEX.test(p.name)) : valid;

  const reserved = new Set([MAIN_GROUP_NAME, ADBLOCK_GROUP_NAME, FINAL_GROUP_NAME, RATIO_GROUP_NAME, NO_RATIO_GROUP_NAME, AUTO_GROUP_NAME, FALLBACK_GROUP_NAME, SEPARATOR_GROUP_NAME, SEPARATOR_GROUP_NAME_2, REGION_OVERVIEW_GROUP_NAME, REGION_OTHER_GROUP_NAME]);
  const proxies = dedupeProxies(filtered).filter((p) => {
    if (!reserved.has(p.name)) return true;
    console.warn(`[代理脚本] 节点名与策略组名冲突，已跳过: ${p.name}`);
    return false;
  });
  config.proxies = proxies;

  const proxyNames = proxies.map((p) => p.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  /* ---- 倍率分组 ---- */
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
    if (noRatioNames.length > 0) ratioEntries.push({ r: 1, g: mkTestGroup(NO_RATIO_GROUP_NAME, noRatioNames, ratioType) });
    ratioEntries.sort((a, b) => a.r - b.r);
  }
  const ratioSubGroups = ratioEntries.map((e) => e.g);
  const ratioOverviewGroup = ratioSubGroups.length > 0 ? { name: RATIO_GROUP_NAME, type: 'select', proxies: ratioSubGroups.map((g) => g.name) } : null;

  /* ---- 地区分组 ---- */
  const enableRegion = ruleOptionsEnable.地区动态分组 === true && proxyNames.length > 0;
  const regionType = ruleOptionsEnable.地区分组自动测速 === true ? 'url-test' : 'select';
  const regionSubGroups = [];
  let regionOverviewGroup = null;

  if (enableRegion) {
    const rMap = new Map();
    proxies.forEach((p) => pushTo(rMap, detectRegion(p.name), p.name));
    REGION_RULES.map((r) => r.name).concat(REGION_OTHER_GROUP_NAME).forEach((rn) => {
      const names = rMap.get(rn);
      if (names && names.length > 0) regionSubGroups.push(mkTestGroup(rn, names, regionType));
    });
    if (regionSubGroups.length > 0) regionOverviewGroup = { name: REGION_OVERVIEW_GROUP_NAME, type: 'select', proxies: regionSubGroups.map((g) => g.name) };
  }

  /* ---- 自动选择 / 故障转移 ---- */
  const enableAuto = ruleOptionsEnable[AUTO_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableFallback = ruleOptionsEnable[FALLBACK_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  // 自动测速候选节点：先按倍率过滤
  let autoTestProxies = proxyNames;
  if (AUTO_SELECT_RATIO_FILTER.enable !== false) {
    autoTestProxies = proxyNames.filter((n) => { const r = extractRatio(n); return r === null || parseFloat(r) <= AUTO_SELECT_MAX_RATIO; });
    if (autoTestProxies.length === 0) {
      console.warn(`[代理脚本] 所有节点倍率均高于 ${AUTO_SELECT_MAX_RATIO}，⚡ 自动选择已回退为全量节点`);
      autoTestProxies = proxyNames;
    }
  }

  // 再按数量限制【随机】抽 N 个（不按订阅顺序取前 N 个）
  if (ruleOptionsEnable.自动测速数量限制 !== false && autoTestProxies.length > AUTO_SELECT_MAX_NODES) {
    const pool = autoTestProxies.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i];
      pool[i] = pool[j];
      pool[j] = t;
    }
    autoTestProxies = pool.slice(0, AUTO_SELECT_MAX_NODES);
  }

  const fallbackProxies = FALLBACK_USES_RATIO_FILTER && autoTestProxies.length > 0 ? autoTestProxies : proxyNames;

  /* ---- 组装策略组 ---- */
  const groups = [];

  groups.push({
    name: mainGroup,
    type: 'select',
    proxies: [enableAuto && AUTO_GROUP_NAME, enableFallback && FALLBACK_GROUP_NAME, ratioOverviewGroup && RATIO_GROUP_NAME, regionOverviewGroup && REGION_OVERVIEW_GROUP_NAME, ...usableNames].filter(Boolean),
  });

  if (enableAuto) groups.push({ name: AUTO_GROUP_NAME, type: 'url-test', proxies: autoTestProxies, url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE });

  groups.push({
    name: FINAL_GROUP_NAME,
    type: 'select',
    proxies: [mainGroup, ratioOverviewGroup && RATIO_GROUP_NAME, regionOverviewGroup && REGION_OVERVIEW_GROUP_NAME, enableAuto && AUTO_GROUP_NAME, enableFallback && FALLBACK_GROUP_NAME, 'DIRECT', 'REJECT'].filter(Boolean),
  });

  if (enableAdblock) groups.push({ name: ADBLOCK_GROUP_NAME, type: 'select', proxies: ['REJECT', 'DIRECT', mainGroup] });

  if (enableFallback) groups.push({ name: FALLBACK_GROUP_NAME, type: 'fallback', proxies: fallbackProxies, url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT });

  if (ratioSubGroups.length > 0) groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME), ...(ratioOverviewGroup ? [ratioOverviewGroup] : []), ...ratioSubGroups);

  if (regionSubGroups.length > 0) groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME_2), ...(regionOverviewGroup ? [regionOverviewGroup] : []), ...regionSubGroups);

  config['proxy-groups'] = groups;

  // 关键修复：客户端「其他功能」的自定义按钮 = ruleOptionsEnable 的全部开关
  Compatible_With_Bettbox.policyGroupOptions = ALL_TOGGLE_KEYS.slice();

  /* ---- 规则 / 基础配置 / DNS ---- */
  config.rules = buildProxyRules(mainGroup, enableAdblock);
  config.mode = 'rule';
  config['unified-delay'] = true;
  config['tcp-concurrent'] = true;
  config.ipv6 = true;

  applyDns(config);

  config['rule-providers'] = buildRuleProviders(enableAdblock, collectReferencedRuleSetNames(config.rules, config.dns));
  return config;
}

/* ============================ 规则集清单（六扇门订阅.yaml） ============================ */
// target: direct=DIRECT / proxy=🚀 节点选择 / reject=🚫 广告拦截
// format: text=.list 纯文本 / yaml=.yaml 结构（已全部显式写出）/ mrs= Mihomo 二进制规则集
const RULE_SET_LIST = [
  { name: 'playstore_0',        target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/PlayStore.list' },
  { name: 'cfnat_1',            target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/CFnat.list' },
  { name: 'localareanetwork_2', target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/LocalAreaNetwork.list' },
  { name: 'unban_3',            target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/UnBan.list' },
  { name: 'banad_4',            target: 'reject', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanAD.list' },
  { name: 'banprogramad_5',     target: 'reject', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanProgramAD.list' },
  // ↓↓↓ 新增：广告拦截 · 前置轮（Smart-Config-Kit 融合规则集）
  { name: 'scki-fused-010-ad-domain',   target: 'reject', format: 'mrs',  behavior: 'domain',    url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-010-ad-domain.mrs?scki=v6.0.36' },
  { name: 'scki-fused-010-ad-ipcidr',   target: 'reject', format: 'mrs',  behavior: 'ipcidr',    url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-010-ad-ipcidr.mrs?scki=v6.0.36' },
  { name: 'scki-fused-010-ad-residual', target: 'reject', format: 'yaml', behavior: 'classical', url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-010-ad-residual.yaml?scki=v6.0.36' },
  // ↑↑↑ 新增结束
  { name: 'googlefcm_6',        target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/GoogleFCM.yaml' },
  { name: 'googlefcm_list',     target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/GoogleFCM.list' },
  { name: 'googlecn_7',         target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/GoogleCN.yaml' },
  { name: 'googlecn_list',      target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/GoogleCN.list' },
  { name: 'steamcn_8',          target: 'direct', format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/SteamCN.yaml' },
  { name: 'steamcn_list',       target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/SteamCN.list' },
  { name: 'bing_9',             target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bing.yaml' },
  { name: 'bing_list',          target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Bing.list' },
  { name: 'onedrive_10',        target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/OneDrive.yaml' },
  { name: 'onedrive_list',      target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/OneDrive.list' },
  { name: 'microsoft_11',       target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Microsoft.yaml' },
  { name: 'microsoft_list',     target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Microsoft.list' },
  { name: 'apple_12',           target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Apple.yaml' },
  { name: 'apple_list',         target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Apple.list' },
  { name: 'telegram_13',        target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Telegram.yaml' },
  { name: 'telegram_list',      target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Telegram.list' },
  { name: 'openai_14',          target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/OpenAi.yaml' },
  { name: 'openai_list',        target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/OpenAi.list' },
  { name: 'ai_15',              target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/ai.list' },
  { name: 'copilot_16',         target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Copilot.list' },
  { name: 'githubcopilot_17',   target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/GithubCopilot.list' },
  { name: 'claude_18',          target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Claude.list' },
  { name: 'cloudflarecidr_19',  target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/CloudflareCIDR.list' },
  { name: 'neteasemusic_20',    target: 'direct', format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/NetEaseMusic.yaml' },
  { name: 'neteasemusic_list',  target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/NetEaseMusic.list' },
  { name: 'epic_21',            target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Epic.yaml' },
  { name: 'epic_list',          target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Epic.list' },
  { name: 'origin_22',          target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Origin.yaml' },
  { name: 'origin_list',        target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Origin.list' },
  { name: 'sony_23',            target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Sony.yaml' },
  { name: 'sony_list',          target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Sony.list' },
  { name: 'steam_24',           target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Steam.yaml' },
  { name: 'steam_list',         target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Steam.list' },
  { name: 'nintendo_25',        target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Nintendo.yaml' },
  { name: 'nintendo_list',      target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Nintendo.list' },
  { name: 'youtube_26',         target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/YouTube.yaml' },
  { name: 'youtube_list',       target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/YouTube.list' },
  { name: 'netflix_27',         target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Netflix.yaml' },
  { name: 'netflix_list',       target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Netflix.list' },
  { name: 'bahamut_28',         target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bahamut.yaml' },
  { name: 'bahamut_list',       target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Bahamut.list' },
  { name: 'bilibilihmt_29',     target: 'direct', format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/BilibiliHMT.yaml' },
  { name: 'bilibilihmt_list',   target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/BilibiliHMT.list' },
  { name: 'bilibili_30',        target: 'direct', format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bilibili.yaml' },
  { name: 'bilibili_list',      target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Bilibili.list' },
  { name: 'chinamedia_31',      target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaMedia.list' },
  { name: 'proxymedia_32',      target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ProxyMedia.list' },
  { name: 'emby_33',            target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/Emby.list' },
  { name: 'proxygfwlist_34',    target: 'proxy',  format: 'yaml', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/ProxyGFWlist.yaml' },
  { name: 'proxygfwlist_list',  target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ProxyGFWlist.list' },
  { name: 'proxy_35',           target: 'proxy',  format: 'text', url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/proxy.list' },
  { name: 'direct_36',          target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/direct.list' },
  { name: 'chinaip_list',       target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaIp.list' },
  { name: 'chinadomain_37',     target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaDomain.list' },
  { name: 'chinacompanyip_38',  target: 'direct', format: 'yaml', behavior: 'ipcidr', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/ChinaCompanyIp.yaml' },
  { name: 'chinacompanyip_list', target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaCompanyIp.list' },
  { name: 'download_39',        target: 'direct', format: 'text', url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Download.list' },
  // ↓↓↓ 新增：广告拦截 · 后置轮（残余广告补充拦截）
  { name: 'scki-fused-016-ad-domain',   target: 'reject', format: 'mrs',  behavior: 'domain',    url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-016-ad-domain.mrs?scki=v6.0.36' },
  { name: 'scki-fused-016-ad-ipcidr',   target: 'reject', format: 'mrs',  behavior: 'ipcidr',    url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-016-ad-ipcidr.mrs?scki=v6.0.36' },
  { name: 'scki-fused-016-ad-residual', target: 'reject', format: 'yaml', behavior: 'classical', url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-016-ad-residual.yaml?scki=v6.0.36' },
  // ↑↑↑ 新增结束
  { name: 'adobe_40',           target: 'reject', format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/adobe.list' },
  { name: 'idm_41',             target: 'reject', format: 'text', url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/IDM.list' },
];

// 把 manual_direct 也纳入已定义规则集，避免 sanitizeDnsRuleSetRefs 误删它的引用
const DEFINED_RULE_SET_NAMES = new Set([MANUAL_DIRECT_RULE_SET.name, ...RULE_SET_LIST.map((e) => e.name)]);
const RULE_SET_PREFIX = 'rule-set:';

/* ============================ 规则集引用 / 清洗 ============================ */

// 从文本中提取 rule-set 名
function addRuleSetRefsFromText(text, nameSet) {
  if (typeof text !== 'string') return;
  const m = text.match(/^\s*RULE-SET\s*,\s*([^,\s]+)\s*,/i);
  if (m) nameSet.add(m[1]);
  const re = /rule-set:([^\s'",\]]+)/gi;
  let x;
  while ((x = re.exec(text)) !== null) nameSet.add(x[1]);
}

// 递归收集所有 rule-set 名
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

// 收集 rules + dns 引用的规则集名
function collectReferencedRuleSetNames(rules, dnsConfig) {
  const nameSet = new Set();
  collectRuleSetNamesDeep(rules, nameSet);
  collectRuleSetNamesDeep(dnsConfig, nameSet);
  return nameSet;
}

// 移除 DNS 里未定义的规则集引用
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

/* ============================ rule-providers / 规则 ============================ */

// 生成 rule-providers（只生成被引用的）
function buildRuleProviders(enableAdblock, referencedNames) {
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
    if (e.target === 'reject' && !enableAdblock) return;
    if (e.target === 'proxy' && !ENABLE_PROXY_RULESETS) return void (skipped += 1);
    if (referencedNames && referencedNames.size > 0 && !referencedNames.has(e.name)) return void (skipped += 1);

    const fmt = e.format || 'yaml'; // 兜底（所有条目已显式写 format）
    const ext = fmt === 'text' ? 'list' : fmt === 'mrs' ? 'mrs' : 'yaml';
    providers[e.name] = {
      type: 'http',
      behavior: e.behavior || 'classical',
      format: fmt,
      url: e.url,
      path: `./ruleset/${e.name}.${ext}`,
      interval: 86400,
    };
  });

  if (skipped > 0) console.log(`[代理脚本] 跳过 ${skipped} 个未被 rules/dns 引用的规则集`);
  return providers;
}

// 规则出口映射
function ruleTargetOf(e, mainGroup) {
  return e.target === 'proxy' ? mainGroup : e.target === 'reject' ? ADBLOCK_GROUP_NAME : 'DIRECT';
}

// 生成规则：manual_direct 直连 → 规则集 → MATCH 兜底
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

/* ============================ 导出 ============================ */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { main, Compatible_With_Bettbox, ruleOptionsEnable };
}
