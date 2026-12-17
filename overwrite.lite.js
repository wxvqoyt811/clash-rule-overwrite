/**
 * Clash / Mihomo 订阅覆写脚本（精简版，功能与全量版一致）
 *
 * 分流：手动直连域名规则集 -> DIRECT；内网/保留段 -> DIRECT；广告 -> 🚫 广告拦截；
 *       大陆域名/IP -> DIRECT；海外域名/IP -> 🚀 节点选择；GEOIP,CN -> DIRECT；其余 -> 🐟 漏网之鱼
 */

/* ==================== 配置区 ==================== */
// 手动直连域名：外部 TXT 规则集（一行一个域名，推荐写 +.google.com，内核下载后置顶直连）
const DIRECT_TXT = 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/direct-domains.txt';
const DIRECT_SET = 'manual_direct';

const TEST_URL = 'http://www.gstatic.com/generate_204';
const TEST_TIMEOUT = 2000;
const TEST_INTERVAL = 7200;   // 故障后最长 5 分钟切换
const TEST_TOLERANCE = 0;    // 测速完成即切换

const AUTO_SELECT_RATIO_FILTER = { enable: true, maxRatio: 2 };
const FALLBACK_USES_RATIO_FILTER = true; // 故障转移共用倍率过滤结果

const ENABLE_PROXY_RULESETS = true;      // 海外规则集 -> 节点选择
const ENABLE_DNS_DIRECT_RULES = true;    // DNS 域名直连，防解析环路

const ENABLED_DIRECT_SETS = [
  'localareanetwork_2', 'unban_3', 'cfnat_1', 'direct_36', 'chinamedia_31',
  'bilibili_30', 'bilibilihmt_29', 'steamcn_8', 'chinacompanyip_38', 'download_39',
];

const Compatible_With_Bettbox = { ruleOptionsEnable: true };

const G = {
  MAIN: '🚀 节点选择', AD: '🚫 广告拦截', FINAL: '🐟 漏网之鱼',
  RATIO: '📊 节点倍率', NORATIO: '无标识 x1', AUTO: '⚡ 自动选择',
  FALLBACK: '故障转移', SEP1: '——倍率——', SEP2: '——国家——',
  REGION: '🌍 地区选择', OTHER: '🌐 其他',
};

const ruleOptionsEnable = {
  [G.AUTO]: true,
  [G.FALLBACK]: false,
  广告拦截: true,
  过滤信息节点: false,     // 默认过滤「剩余流量/套餐到期」等假节点
  节点倍率动态分组: true,
  倍率分组自动测速: true,
  地区动态分组: false,
  地区分组自动测速: false,
};

const MAX_RATIO =
  Number.isFinite(AUTO_SELECT_RATIO_FILTER.maxRatio) &&
  AUTO_SELECT_RATIO_FILTER.maxRatio > 0
    ? AUTO_SELECT_RATIO_FILTER.maxRatio
    : 2;

const INFO_RE = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;
const RESERVED_PROXY_NAMES = new Set([
  'DIRECT', 'REJECT', 'REJECT-DROP', 'COMPATIBLE', 'PASS', 'PASS-RULE', 'GLOBAL',
]);
const RESERVED_GROUP_NAMES = new Set(Object.values(G));

/* ==================== 倍率解析 ==================== */
function extractRatio(name) {
  if (typeof name !== 'string') return null;
  const s = name
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');
  const m =
    s.match(/(?:^|[^A-Za-z0-9])[xX×*Ｘｘ]\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9])/) ||
    s.match(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*[xX×*Ｘｘ](?![A-Za-z0-9])/) ||
    s.match(/(\d+(?:\.\d+)?)\s*倍/);
  return m ? m[1] : null; // 要求倍率符号为独立 token，避免 Max2 / TX3 误判
}

/* ==================== 地区识别 ==================== */
// [组名, 关键词(/分隔), 代码(,分隔)] —— 首个代码用于自动生成国旗
const REGION_TABLE = [
  ['美国', '美国/美國/United States/洛杉矶/圣何塞/西雅图/纽约/达拉斯/芝加哥/迈阿密/硅谷/凤凰城', 'US,USA'],
  ['香港', '香港/Hong Kong/HongKong/深港', 'HK,HKG'],
  ['澳门', '澳门/澳門/Macau/Macao/氹仔/路环', 'MO,MAC'],
  ['台湾', '台湾/台灣/Taiwan/台北/新北/台中/高雄', 'TW,TWN'],
  ['日本', '日本/Japan/东京/東京/大阪/埼玉/名古屋/福冈', 'JP,JPN'],
  ['新加坡', '新加坡/狮城/Singapore/樟宜', 'SG,SGP'],
  ['韩国', '韩国/韓國/Korea/首尔/首爾/春川/釜山', 'KR,KOR'],
  ['英国', '英国/英國/United Kingdom/Britain/伦敦/倫敦/曼彻斯特', 'GB,UK,GBR'],
  ['德国', '德国/德國/Germany/法兰克福/法蘭克福/柏林/慕尼黑', 'DE,DEU'],
  ['法国', '法国/法國/France/巴黎/马赛/里昂', 'FR,FRA'],
  ['加拿大', '加拿大/Canada/多伦多/多倫多/温哥华/溫哥華/蒙特利尔', 'CA,CAN'],
  ['澳大利亚', '澳大利亚/澳洲/Australia/悉尼/雪梨/墨尔本/布里斯班', 'AU,AUS'],
  ['阿根廷', '阿根廷/Argentina/布宜诺斯艾利斯', 'AR,ARG'],
  ['芬兰', '芬兰/芬蘭/Finland/赫尔辛基/赫爾辛基', 'FI,FIN'],
  ['意大利', '意大利/義大利/Italy/米兰/米蘭/罗马/羅馬', 'IT,ITA'],
];

const flagOf = (code) =>
  [...code.slice(0, 2)]
    .map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65))
    .join('');

const REGION_RULES = REGION_TABLE.map(([label, words, codes]) => {
  const list = codes.split(',');
  const flag = flagOf(list[0]);
  return {
    name: `${flag} ${label}`,
    pattern: new RegExp(
      [
        words.split('/').join('|'),
        flag,
        `(?:^|[^A-Za-z])(?:${list.join('|')})(?=\\d|[^A-Za-z]|$)`,
      ].join('|'),
      'i'
    ),
  };
});

function detectRegion(name) {
  for (const rule of REGION_RULES) if (rule.pattern.test(name)) return rule.name;
  return G.OTHER;
}

/* ==================== 规则集定义 ==================== */
const BASE = {
  w: 'https://raw.githubusercontent.com/wxvqoyt811/ACL4SSR1/master/Clash/',
  c: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/',
  s: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/',
};
BASE.p = BASE.w + 'Providers/';
BASE.r = BASE.p + 'Ruleset/';

const CAT = { AD: '广告拦截', DE: '直连', PX: '代理' };

// 每条："名称|基址|文件|格式(t=text，空=yaml)|behavior(空=classical)"
const RS_SPEC = {
  [CAT.AD]: [
    'banad_4|w|BanAD.list|t', 'banprogramad_5|w|BanProgramAD.list|t',
    'adobe_40|c|adobe.list|t', 'idm_41|c|IDM.list|t',
  ],
  [CAT.DE]: [
    'localareanetwork_2|w|LocalAreaNetwork.list|t', 'unban_3|w|UnBan.list|t',
    'cfnat_1|c|CFnat.list|t', 'direct_36|s|direct.list|t',
    'chinacompanyip_38|p|ChinaCompanyIp.yaml||ipcidr',
    'chinamedia_31|w|ChinaMedia.list|t', 'steamcn_8|r|SteamCN.yaml',
    'bilibili_30|r|Bilibili.yaml', 'bilibilihmt_29|r|BilibiliHMT.yaml',
    'download_39|w|Download.list|t',
  ],
  [CAT.PX]: [
    'playstore_0|c|PlayStore.list|t', 'googlecn_7|r|GoogleCN.yaml',
    'googlefcm_6|r|GoogleFCM.yaml', 'telegram_13|r|Telegram.yaml',
    'openai_14|r|OpenAi.yaml', 'ai_15|c|ai.list|t',
    'copilot_16|c|Copilot.list|t', 'githubcopilot_17|c|GithubCopilot.list|t',
    'claude_18|c|Claude.list|t', 'cloudflarecidr_19|c|CloudflareCIDR.list|t',
    'youtube_26|r|YouTube.yaml', 'netflix_27|r|Netflix.yaml',
    'bahamut_28|r|Bahamut.yaml', 'proxymedia_32|w|ProxyMedia.list|t',
    'emby_33|c|Emby.list|t', 'bing_9|r|Bing.yaml',
    'onedrive_10|r|OneDrive.yaml', 'microsoft_11|r|Microsoft.yaml',
    'apple_12|p|Apple.yaml', 'neteasemusic_20|r|NetEaseMusic.yaml',
    'epic_21|r|Epic.yaml', 'origin_22|r|Origin.yaml',
    'sony_23|r|Sony.yaml', 'steam_24|r|Steam.yaml',
    'nintendo_25|r|Nintendo.yaml', 'proxygfwlist_34|p|ProxyGFWlist.yaml',
    'proxy_35|s|proxy.list|t',
  ],
};

const PROVIDERS = Object.entries(RS_SPEC).flatMap(([cat, list]) =>
  list.map((spec) => {
    const [name, base, file, fmt, behavior] = spec.split('|');
    const isText = fmt === 't';
    return {
      cat, name,
      url: BASE[base] + file,
      format: isText ? 'text' : 'yaml',
      behavior: behavior || 'classical', // 关键：.list/.yaml 均为规则行，不能当 domain
      ext: isText ? 'list' : 'yaml',
    };
  })
);

const DEFINED_RULE_SET_NAMES = new Set(PROVIDERS.map((p) => p.name));
const namesOfCat = (cat) => PROVIDERS.filter((p) => p.cat === cat).map((p) => p.name);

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
  'DOMAIN-SUFFIX,services.googleapis.cn,__MAIN__',
  'DOMAIN-SUFFIX,xn--ngstr-lra8j.com,__MAIN__',
  'DOMAIN,play.google.com,__MAIN__',
  'DOMAIN,android.clients.google.com,__MAIN__',
];

const DNS_DIRECT_RULES = [
  'DOMAIN-SUFFIX,doh.pub,DIRECT',
  'DOMAIN-SUFFIX,dns.alidns.com,DIRECT',
  'DOMAIN-SUFFIX,dns.google,DIRECT',
];

const RULE_SET_PREFIX = 'rule-set:';

// 从 rules + dns 文本中提取所有被引用的 rule-set 名
function collectReferencedRuleSetNames(rules, dns) {
  const out = new Set();
  const text = JSON.stringify([rules, dns]);
  const re = /rule-set:([^\s'"\\,\]]+)|RULE-SET,([^,'"\s]+),/gi;
  let m;
  while ((m = re.exec(text)) !== null) out.add(m[1] || m[2]);
  return out;
}

// 删除 DNS 中引用了未定义 rule-set 的条目，避免 mihomo 报 rule set not found
function sanitizeDnsRuleSetRefs(dns) {
  if (!dns || typeof dns !== 'object') return;
  const unknown = (v) =>
    typeof v === 'string' &&
    v.toLowerCase().startsWith(RULE_SET_PREFIX) &&
    !DEFINED_RULE_SET_NAMES.has(v.slice(RULE_SET_PREFIX.length));

  if (Array.isArray(dns['fake-ip-filter'])) {
    dns['fake-ip-filter'] = dns['fake-ip-filter'].filter((v) => {
      if (unknown(v)) console.warn(`[代理脚本] DNS 引用未定义规则集，已移除: ${v}`);
      return !unknown(v);
    });
  }
  const policy = dns['nameserver-policy'];
  if (policy && typeof policy === 'object') {
    Object.keys(policy).forEach((k) => {
      if (unknown(k)) {
        console.warn(`[代理脚本] DNS 引用未定义规则集，已移除: ${k}`);
        delete policy[k];
      }
    });
  }
}

function buildRuleProviders(enableAdblock, referenced) {
  const out = {};
  let skipped = 0;
  PROVIDERS.forEach((p) => {
    if (p.cat === CAT.AD && !enableAdblock) return;
    if (referenced && !referenced.has(p.name)) { skipped += 1; return; }
    out[p.name] = {
      type: 'http',
      behavior: p.behavior,
      format: p.format,
      url: p.url,
      path: `./ruleset/${p.name}.${p.ext}`,
      interval: 86400,
    };
  });
  // 手动直连域名规则集：外部 TXT（behavior: domain + format: text）
  out[DIRECT_SET] = { type: 'http', behavior: 'domain', format: 'text', url: DIRECT_TXT, path: `./ruleset/${DIRECT_SET}.txt`, interval: 86400 };
  if (skipped) console.log(`[代理脚本] 跳过 ${skipped} 个未被 rules/dns 引用的规则集`);
  return out;
}

function buildProxyRules(mainGroup, enableAdblock) {
  // 0) 手动直连域名规则集 -> DIRECT（最高优先级，排在最前面）
  const rules = [`RULE-SET,${DIRECT_SET},DIRECT`, ...FIXED_RULES_HEAD.map((l) => l.replace(/__MAIN__/g, mainGroup))];

  // 1) 广告拦截（最先匹配）
  if (enableAdblock) namesOfCat(CAT.AD).forEach((n) => rules.push(`RULE-SET,${n},${G.AD}`));

  // 2) DNS 域名直连
  if (ENABLE_DNS_DIRECT_RULES) rules.push(...DNS_DIRECT_RULES);

  // 3) 大陆域名 / 大陆 IP 规则集 -> DIRECT（必须早于代理规则集）
  const directDefined = new Set(namesOfCat(CAT.DE));
  ENABLED_DIRECT_SETS.forEach((n) => {
    if (!directDefined.has(n)) {
      console.warn(`[代理脚本] 直连规则集不存在，已跳过: ${n}`);
      return;
    }
    rules.push(`RULE-SET,${n},DIRECT`);
  });

  // 4) 海外域名 / 海外 IP 规则集 -> 🚀 节点选择
  if (ENABLE_PROXY_RULESETS) {
    namesOfCat(CAT.PX).forEach((n) => rules.push(`RULE-SET,${n},${mainGroup}`));
  }

  // 5) 大陆 IP 兜底直连   6) 其余全部落入 🐟 漏网之鱼（该组第一项即节点选择）
  rules.push('GEOIP,CN,DIRECT');
  rules.push(`MATCH,${G.FINAL}`);
  return rules;
}

/* ==================== 主流程 ==================== */
function main(config) {
  if (!config || typeof config !== 'object') return config;

  const M = G.MAIN;
  const raw = Array.isArray(config.proxies) ? config.proxies : [];
  const providerNames = Object.keys(
    config['proxy-providers'] && typeof config['proxy-providers'] === 'object'
      ? config['proxy-providers']
      : {}
  );

  // 仅含 proxy-providers 的订阅：继续改写会让节点全部消失
  if (raw.length === 0 && providerNames.length > 0) {
    console.warn('[代理脚本] 订阅仅含 proxy-providers，无法安全改写分组，已跳过');
    return config;
  }

  // 节点清洗：信息节点过滤 + 重名/保留名去重 + 组名冲突剔除
  const seen = new Set(RESERVED_PROXY_NAMES);
  const filterInfo = ruleOptionsEnable.过滤信息节点 !== false;
  const proxies = raw.filter((p) => {
    if (!p || typeof p.name !== 'string') return false;
    if (filterInfo && INFO_RE.test(p.name)) return false;
    if (RESERVED_GROUP_NAMES.has(p.name) || seen.has(p.name)) {
      console.warn(`[代理脚本] 跳过冲突/重复节点: ${p.name}`);
      return false;
    }
    seen.add(p.name);
    return true;
  });
  config.proxies = proxies;

  const names = proxies.map((p) => p.name);
  const usable = names.length ? names : ['DIRECT'];
  const on = (k) => ruleOptionsEnable[k] !== false;
  const hasNodes = names.length > 0;
  const gType = (auto) => (auto ? 'url-test' : 'select');
  const testFields = (auto) =>
    auto ? { url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE } : {};

  // ---- 倍率分组 ----
  const ratioOn = on('节点倍率动态分组') && hasNodes;
  const ratioTest = on('倍率分组自动测速');
  const ratioMap = new Map();
  const noRatio = [];

  if (ratioOn) {
    proxies.forEach((p) => {
      const r = extractRatio(p.name);
      if (r === null) { noRatio.push(p.name); return; }
      const key = String(parseFloat(r));
      if (!ratioMap.has(key)) ratioMap.set(key, []);
      ratioMap.get(key).push(p.name);
    });
  }

  const ratioEntries = [];
  if (ratioOn) {
    [...ratioMap.keys()]
      .sort((a, b) => parseFloat(a) - parseFloat(b))
      .forEach((r) => ratioEntries.push({
        r: parseFloat(r),
        g: { name: `倍率 x${r}`, type: gType(ratioTest), proxies: ratioMap.get(r), ...testFields(ratioTest) },
      }));
    if (noRatio.length) ratioEntries.push({
      r: 1,
      g: { name: G.NORATIO, type: gType(ratioTest), proxies: noRatio, ...testFields(ratioTest) },
    });
  }
  ratioEntries.sort((a, b) => a.r - b.r);
  const ratioGroups = ratioEntries.map((e) => e.g);
  const ratioOverview = ratioGroups.length
    ? { name: G.RATIO, type: 'select', proxies: ratioGroups.map((g) => g.name) }
    : null;

  // ---- 地区分组 ----
  const regionOn = ruleOptionsEnable.地区动态分组 === true && hasNodes;
  const regionTest = ruleOptionsEnable.地区分组自动测速 === true;
  const regionGroups = [];
  let regionOverview = null;

  if (regionOn) {
    const map = new Map();
    proxies.forEach((p) => {
      const k = detectRegion(p.name);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(p.name);
    });
    REGION_RULES.map((r) => r.name).concat(G.OTHER).forEach((k) => {
      const list = map.get(k);
      if (!list || !list.length) return;
      regionGroups.push({ name: k, type: gType(regionTest), proxies: list, ...testFields(regionTest) });
    });
    if (regionGroups.length) {
      regionOverview = { name: G.REGION, type: 'select', proxies: regionGroups.map((g) => g.name) };
    }
  }

  // ---- 自动选择 / 故障转移（统一倍率过滤）----
  const enableAuto = on(G.AUTO) && hasNodes;
  const enableFallback = on(G.FALLBACK) && hasNodes;
  const enableAdblock = on('广告拦截');

  let autoProxies = names;
  if (AUTO_SELECT_RATIO_FILTER.enable !== false) {
    autoProxies = names.filter((n) => {
      const r = extractRatio(n);
      return r === null || parseFloat(r) <= MAX_RATIO;
    });
    if (!autoProxies.length) {
      console.warn(`[代理脚本] 节点倍率均高于 ${MAX_RATIO}，自动选择回退为全量节点`);
      autoProxies = names;
    }
  }
  const fallbackProxies =
    FALLBACK_USES_RATIO_FILTER && autoProxies.length ? autoProxies : names;

  // ---- 组装策略组 ----
  const groups = [];
  const sep = (name) => ({ name, type: 'select', proxies: [M] });

  const mainProxies = [];
  if (enableAuto) mainProxies.push(G.AUTO);
  if (enableFallback) mainProxies.push(G.FALLBACK);
  if (ratioOverview) mainProxies.push(G.RATIO);
  if (regionOverview) mainProxies.push(G.REGION);
  mainProxies.push(...usable);
  groups.push({ name: M, type: 'select', proxies: mainProxies });

  if (enableAuto) {
    groups.push({
      name: G.AUTO, type: 'url-test', proxies: autoProxies,
      url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE,
    });
  }

  const finalProxies = [M];
  if (ratioOverview) finalProxies.push(G.RATIO);
  if (regionOverview) finalProxies.push(G.REGION);
  if (enableAuto) finalProxies.push(G.AUTO);
  if (enableFallback) finalProxies.push(G.FALLBACK);
  finalProxies.push('DIRECT', 'REJECT');
  groups.push({ name: G.FINAL, type: 'select', proxies: finalProxies });

  if (enableAdblock) {
    groups.push({ name: G.AD, type: 'select', proxies: ['REJECT', 'DIRECT', M] });
  }

  if (enableFallback) {
    groups.push({
      name: G.FALLBACK, type: 'fallback', proxies: fallbackProxies,
      url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT,
    });
  }

  if (ratioGroups.length) {
    groups.push(sep(G.SEP1));
    if (ratioOverview) groups.push(ratioOverview);
    groups.push(...ratioGroups);
  }

  if (regionGroups.length) {
    groups.push(sep(G.SEP2));
    if (regionOverview) groups.push(regionOverview);
    groups.push(...regionGroups);
  }

  config['proxy-groups'] = groups;

  const createdGroupNames = new Set(groups.map((g) => g.name));
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter(
    (k) => createdGroupNames.has(k)
  );

  config.rules = buildProxyRules(M, enableAdblock);

  config.mode = 'rule';
  config['unified-delay'] = true;
  config['tcp-concurrent'] = true;
  config.ipv6 = true;

  config.hosts = {
    ...(config.hosts && typeof config.hosts === 'object' ? config.hosts : {}),
    'doh.pub': ['1.12.12.12', '120.53.53.53'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],
  };

  // ---------------- DNS：合并式覆写，保留订阅原有 listen 等字段 ----------------
  const prevDns = config.dns && typeof config.dns === 'object' ? config.dns : {};
  const prevFilter = Array.isArray(prevDns['fake-ip-filter']) ? prevDns['fake-ip-filter'] : [];
  const ourFilter = [
    'rule-set:localareanetwork_2', 'rule-set:direct_36', 'rule-set:chinamedia_31',
    '+.local', '+.lan', '+.arpa', 'localhost',
    'time.*.com', 'ntp.*.com', '+.market.xiaomi.com',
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
    'respect-rules': true,
    'fake-ip-filter': Array.from(new Set([...prevFilter, ...ourFilter])),
    'default-nameserver': ['114.114.114.114#DIRECT', 'tls://223.5.5.5#DIRECT'],
    'proxy-server-nameserver': [
      '114.114.114.114#DIRECT', 'tls://223.5.5.5#DIRECT', 'https://doh.pub/dns-query#DIRECT',
    ],
    nameserver: ['https://dns.google/dns-query', 'https://1.1.1.1/dns-query'],
    // 注意：绝不能写 '*'，否则会遮蔽下面的 rule-set 策略与 direct-nameserver
    'nameserver-policy': {
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:chinamedia_31': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:bilibili_30': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    },
    'direct-nameserver': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    'direct-nameserver-follow-policy': true,
  };

  sanitizeDnsRuleSetRefs(config.dns);

  const referenced = collectReferencedRuleSetNames(config.rules, config.dns);
  config['rule-providers'] = buildRuleProviders(enableAdblock, referenced);

  return config;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { main, Compatible_With_Bettbox, ruleOptionsEnable };
}
