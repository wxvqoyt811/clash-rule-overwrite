/* =========================================================================
 * mihomo / FlClash / Bettbox 订阅覆写脚本 · 单文件最终版
 * 单文件自包含：无 require、无外部模块、无 fs/path，客户端只导入这一个文件即可
 * 入口：main(config)   —— 客户端调用
 * 自检：diagnose()     —— 内置基准 + 回归断言（默认不执行，见 RUN_DIAGNOSTICS_ON_LOAD）
 *
 * 来源声明：
 *   1) 垃圾节点屏蔽规则 ← H°21.js（h962123089-bot/moxing）
 *      https://raw.githubusercontent.com/h962123089-bot/moxing/main/H°21.js
 *   2) 广告融合规则集 scki-fused-* ← Smart-Config-Kit（IvanSolis1989）
 *      .../Mihomo内核系/FlClash/FlClash(mihomo).js
 *      规则数据：.../rulesets/generated/fused/mihomo/
 *
 * 注意：ruleOptionsEnable 的键名 = 客户端「其他功能」按钮名，改键名按钮就没了
 * 语法范围：ES6~ES2018（与原版一致），不使用 ?? / ?. / fromEntries，兼容旧 JS 引擎
 * ========================================================================= */
'use strict';

/* ---------------- 1) 参数与开关 ---------------- */
const T = { url: 'http://www.gstatic.com/generate_204', timeout: 2000, interval: 7200, tolerance: 0 };
const MAX_RATIO = 2;                   // 自动选择/故障转移 倍率上限
const MAX_NODES = 10;                  // 自动测速随机抽样上限
const SHUFFLE_SEED = 0;                // 0=真随机；正整数=可复现
const ENABLE_PROXY_RULESETS = true;    // 是否启用「走代理」类规则集
const DEDUPE_MIRROR_RULESETS = false;  // true=跳过与同名 .yaml 重复的 .list（规则数约减半，需自行 diff）
const NO_RESOLVE_IPCIDR = false;       // true=ipcidr 规则集追加 no-resolve（省匹配期 DNS 解析）
const RUN_DIAGNOSTICS_ON_LOAD = false; // true=加载时跑一次自检并打印（排查用，生产保持 false）

const G = {
  main: '🚀 节点选择', ad: '🚫 广告拦截', final: '🐟 漏网之鱼', ratio: '📊 节点倍率',
  noRatio: '无标识 x1', auto: '⚡ 自动选择', fb: '故障转移',
  sepR: '——倍率——', sepC: '——国家——', region: '🌍 地区选择', other: '🌐 其他',
};
const BUILTIN = ['DIRECT', 'REJECT', 'REJECT-DROP', 'COMPATIBLE', 'PASS', 'PASS-RULE', 'GLOBAL'];

const ruleOptionsEnable = {
  [G.auto]: true, [G.fb]: false, 自动测速数量限制: false, 广告拦截: true, 过滤信息节点: false,
  节点倍率动态分组: true, 倍率分组自动测速: true, 地区动态分组: false, 地区分组自动测速: false,
  'Google DNS': false, 'Cloudflare DNS': true,
};
const Compatible_With_Bettbox = { ruleOptionsEnable: true, policyGroupOptions: [] };
const syncBettbox = () => { Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable); };
syncBettbox();

const on = (k, dflt) => {                       // 兼容 true/false、'true'/'false'、键缺失
  const v = ruleOptionsEnable[k];
  if (typeof v === 'string') return v.trim().toLowerCase() === 'true';
  if (typeof v === 'boolean') return v;
  return dflt === undefined ? true : !!dflt;
};
const posNum = (v, dflt) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : dflt);
const MAX_R = posNum(MAX_RATIO, 2);
const MAX_N = Math.floor(posNum(MAX_NODES, 200));

/* ---------------- 2) 垃圾节点屏蔽（72 条原始规则，逐条保留） ---------------- */
const JUNK_CS = [ // 区分大小写分支（47 条）
  /(剩余|剩餘)(流量|時間|时间)/, /(流量)(剩余|剩餘|已用|用完|不足)/,
  /套餐(到期|剩余|剩餘|信息|流量|过期|過期)/, /流量重置\s*(剩余|剩餘|时间|時間|日期|日|[:：]|\d)/,
  /流量(包剩余|包剩餘)/, /重置(时间|時間|日期)/, /(距离|距離|距)?\s*(下次|下一次)\s*(流量)?\s*重置/,
  /重置\s*(剩余|剩餘)/, /(距离|距離|距)\s*[^，。]{0,6}重置\s*(剩余|剩餘|还有|還有)?\s*[:：]?\s*\d/,
  /重置日\s*[:：]/, /\d+\s*(号|號|日)\s*重置/, /重置流量/,
  /(距离|距離|距)\s*(套餐|订阅|訂閱)?\s*(到期|过期|過期|失效)/, /(到期|过期|過期)\s*(剩余|剩餘)/,
  /(剩余|剩餘)\s*(天数|天數)\s*[:：]?\s*\d/, /(有效期|套餐)\s*(剩余|剩餘)/,
  /(到期|过期|過期)(时间|時間|日期|日)?\s*[:：]?\s*20\d\d/, /(到期|过期|過期)(时间|時間|日期|日)?\s*[:：]\s*\d/,
  /(套餐|订阅|訂閱|账号|帳號)(到期|过期|過期)/, /(已|已经|已經)(到期|过期|過期|失效|下线|下線)/,
  /有效期(至|到|截止)/,
  /(官方|最新|备用|備用|防失联|防失聯)(网站|網站|网址|網址|地址|域名|链接|連結)/,
  /(官网|官網)(地址|链接|連結|域名)/, /(订阅|訂閱)(链接|連結|地址|更新)/,
  /(请|請)?(更新|刷新)(订阅|訂閱)/, /防失联|防失聯/, /(最新|备用|備用)(网址|網址|域名)/,
  /(官网|官網|网址|網址|域名)\s*[:：]/, /(群聊|加群|进群|進群|入群)/, /^\s*@[\w]{3,}\s*$/,
  /^\s*流量\s*[:：]/, /^\s*[【\[][^】\]]*(节点|節點|专线|專線|线路|線路|地区|地區)[】\]]\s*$/,
  /^\s*[-=_~*#+]{2,}.*[-=_~*#+]{2,}\s*$/, /^\s*[-=_~*]{3,}\s*\S/, /\S\s*[-=_~*]{3,}\s*$/,
  /(免流区|专区|專區|分区|分區|分组|分組|节点区|節點區|线路区|線路區)\s*[-=_~*]*$/,
  /(广告|廣告)(推广|推廣|招商|位)/, /(推广|推廣)(广告|廣告|链接|連結)/, /招商(代理|加盟)?/,
  /(立即|点击|點擊)(购买|購買|续费|續費|充值)/, /(购买|購買|续费|續費|充值)(地址|链接|連結|优惠|優惠)/,
  /(限时|限時|优惠|優惠)(活动|活動|套餐)/, /(重要|维护|維護|系统|系統)?(公告|通知)\s*[:：]/,
  /^(公告|通知|维护|維護)([:：]|$)/, /(节点|節點)(维护|維護|故障|失效|下线|下線|不可用)/,
  /(维护|維護)中\s*[:：]?$/, /^\s*\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?\s*$/,
];

const JUNK_CI = [ // /i 分支（25 条）
  /剩余\s*(流量|時間|时间)?\s*[:：]?\s*[\d.]+\s*(gb|tb|mb|g|t)\b/i,
  /(已用|總計|总计|总量|總量)(流量)?\s*[:：]?\s*[\d.]+\s*(gb|tb|mb|g|t)?\b/i,
  /\b(next\s+reset|reset\s+in|days?\s+(until|to)\s+reset)\b/i,
  /\b(remaining|used|total)\s+(traffic|data|bandwidth)\b/i,
  /^(traffic|expire|expiry|used|remaining|total)\s*[:：]/i,
  /\b(traffic|data)\s+(remaining|used|left)\b/i,
  /\b(expir(e|es|ed|y|ation)|valid\s+until)\b\s*[:：]?\s*\d/i,
  /(官网|官網)(地址|链接|連結|域名|网址|網址)?\s*[:：]?\s+(https?:\/\/)?(www\.)?[\w-]+\.[a-z]{2,}/i,
  /\b(official\s+(website|site|url)|subscribe|subscription\s+(link|url|expired))\b/i,
  /https?:\/\//i, /\bwww\.[\w-]+\.[a-z]{2,}/i, /\bt\.me\//i, /\btelegram\.me\//i,
  /(tg|telegram|电报|電報|qq|微信|vx|v信|官方|交流|用户|用戶|粉丝|粉絲)\s*(群(?!岛|島)|频道|頻道|channel)/i,
  /(tg|telegram|电报|電報|频道|頻道|群组|群組)\s*[:：]?\s*@[\w]{3,}/i,
  /^\s*[-=_~*#+【\[(（]*\s*vip\s*(专区|專區|免流区|分区|分區|节点区|節點區|线路区|線路區|专线区|專線區|用户区|用戶區|会员区|會員區|节点|節點|线路|線路|专线|專線|会员|會員|用户|用戶|套餐|区|區)?\s*[-=_~*#+】\])）]*$/i,
  /\bvip\b[^\n]*(免流区|专区|專區|分区|分區|节点区|節點區|线路区|線路區|专线区|專線區)/i,
  /(免流区|专区|專區|分区|分區|节点区|節點區|线路区|線路區|专线区|專線區)[^\n]*\bvip\b/i,
  /\bvip\s*(专区|專區|免流区|分区|分區|区|區)(?![\u4e00-\u9fff])/i,
  /(联系|聯繫|添加)(客服|微信|qq|tg|telegram)/i,
  /(客服|售后|售後)\s*(qq|微信|tg|telegram|[:：])/i,
  /(加入|进|進)(tg|telegram)?\s*(群|频道|頻道)/i,
  /\b(advertisement|promotion|buy\s+now|renew\s+now|customer\s+service)\b/i,
  /^\s*[\d.]+\s*(gb|tb|mb)\s*$/i,
  /^\s*(https?:\/\/)?(www\.)?[\w-]+\.(com|net|org|xyz|top|vip|cc|io|me)\s*$/i,
];

// 合并成 2 个正则：每节点 72 次 test → 2 次（均无 g 标志，无 lastIndex 状态，语义等价，diagnose 有断言）
const JUNK_RE = [
  new RegExp(JUNK_CS.map((r) => r.source).join('|')),
  new RegExp(JUNK_CI.map((r) => r.source).join('|'), 'i'),
];
const JUNK_SERVERS = new Set(['example.com', 'example.org', 'your-server', 'your_server', '127.0.0.1', '0.0.0.0', '::1', 'localhost']);

const cleanName = (s) => String(s == null ? '' : s).replace(/[\u200b-\u200f\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').trim();
const isJunkName = (name) => { const n = cleanName(name); return !n || JUNK_RE[0].test(n) || JUNK_RE[1].test(n); };
const isJunkProxy = (p) => !p || typeof p.name !== 'string'
| (typeof p.server === 'string' && JUNK_SERVERS.has(p.server.trim().toLowerCase()))
| isJunkName(p.name);

/* ---------------- 3) 工具 ---------------- */
const pushTo = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };

const ratioOf = (name) => {
  const n = String(name == null ? '' : name)
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/．/g, '.');
  const m = n.match(/(?:^|[^A-Za-z0-9])[xX×*Ｘｘ]\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9])/)
| n.match(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*[xX×*Ｘｘ](?![A-Za-z0-9])/)
| n.match(/(\d+(?:\.\d+)?)\s*倍/);
  return m ? parseFloat(m[1]) : null;
};

const REGIONS = [
  ['🇺🇸 美国', '美国|美國|United States|洛杉矶|圣何塞|西雅图|纽约|达拉斯|芝加哥|迈阿密|硅谷|凤凰城', 'US|USA', '🇺🇸'],
  ['🇭🇰 香港', '香港|Hong Kong|HongKong|深港', 'HK|HKG', '🇭🇰'],
  ['🇲🇴 澳门', '澳门|澳門|Macau|Macao|氹仔|路环', 'MO|MAC', '🇲🇴'],
  ['🇹🇼 台湾', '台湾|台灣|Taiwan|台北|新北|台中|高雄', 'TW|TWN', '🇹🇼'],
  ['🇯🇵 日本', '日本|Japan|东京|東京|大阪|埼玉|名古屋|福冈', 'JP|JPN', '🇯🇵'],
  ['🇸🇬 新加坡', '新加坡|狮城|Singapore|樟宜', 'SG|SGP', '🇸🇬'],
  ['🇰🇷 韩国', '韩国|韓國|Korea|首尔|首爾|春川|釜山', 'KR|KOR', '🇰🇷'],
  ['🇬🇧 英国', '英国|英國|United Kingdom|Britain|伦敦|倫敦|曼彻斯特', 'UK|GB|GBR', '🇬🇧'],
  ['🇩🇪 德国', '德国|德國|Germany|法兰克福|法蘭克福|柏林|慕尼黑', 'DE|DEU', '🇩🇪'],
  ['🇫🇷 法国', '法国|法國|France|巴黎|马赛|里昂', 'FR|FRA', '🇫🇷'],
  ['🇨🇦 加拿大', '加拿大|Canada|多伦多|多倫多|温哥华|溫哥華|蒙特利尔', 'CA|CAN', '🇨🇦'],
  ['🇦🇺 澳大利亚', '澳大利亚|澳洲|Australia|悉尼|雪梨|墨尔本|布里斯班', 'AU|AUS', '🇦🇺'],
  ['🇦🇷 阿根廷', '阿根廷|Argentina|布宜诺斯艾利斯', 'AR|ARG', '🇦🇷'],
  ['🇫🇮 芬兰', '芬兰|芬蘭|Finland|赫尔辛基|赫爾辛基', 'FI|FIN', '🇫🇮'],
  ['🇮🇹 意大利', '意大利|義大利|Italy|米兰|米蘭|罗马|羅馬', 'IT|ITA', '🇮🇹'],
].map((r) => [r[0], new RegExp(`${r[1]}|${r[3]}|(?:^|[^A-Za-z])(?:${r[2]})(?=\\d|[^A-Za-z]|$)`, 'i')]);

const regionOf = (name) => { for (const r of REGIONS) if (r[1].test(name)) return r[0]; return G.other; };

const testGroup = (name, proxies, type) => ({
  name, type, proxies,
  ...(type === 'url-test' ? { url: T.url, interval: T.interval, timeout: T.timeout, tolerance: T.tolerance } : {}),
});
const sepGroup = (name) => ({ name, type: 'select', proxies: [G.main] });

/* ---------------- 4) 规则集清单 ---------------- */
/* 保底① 直连清单（已改为 /rules/ 路径） */
const DIRECT_SET = {
  name: 'manual_direct',
  url: 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/rules/direct-domains.txt',
};
/* 保底② 代理清单（新增：全部走默认代理组 G.main） */
const PROXY_SET = {
  name: 'manual_proxy',
  url: 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/rules/proxy-domains.txt',
};
const RAW = 'https://raw.githubusercontent.com/';
const BASE = {
  c: `${RAW}cmliu/ACL4SSR/refs/heads/main/Clash/`,
  a: `${RAW}ACL4SSR/ACL4SSR/master/Clash/`,
  r: `${RAW}ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/`,
  v: `${RAW}ACL4SSR/ACL4SSR/master/Clash/Providers/`,
  s: `${RAW}UlinoyaPed/ShellClash/dev/lists/`,
  f: `${RAW}IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/`,
};
const TGT = { p: 'proxy', d: 'direct', r: 'reject' };
const FMT = { t: 'text', y: 'yaml', m: 'mrs' };

/* 格式: 名称 出口 格式 地址 行为(可省) —— 71 条与原脚本一一对应 */
const SPEC = [
  'playstore_0 p t c:PlayStore.list', 'cfnat_1 d t c:CFnat.list',
  'localareanetwork_2 d t a:LocalAreaNetwork.list', 'unban_3 d t a:UnBan.list',
  'banad_4 r t a:BanAD.list', 'banprogramad_5 r t a:BanProgramAD.list',
  'scki-fused-010-ad-domain r m f:scki-fused-010-ad-domain.mrs?scki=v6.0.36 domain',
  'scki-fused-010-ad-ipcidr r m f:scki-fused-010-ad-ipcidr.mrs?scki=v6.0.36 ipcidr',
  'scki-fused-010-ad-residual r y f:scki-fused-010-ad-residual.yaml?scki=v6.0.36 classical',
  'googlefcm_6 p y r:GoogleFCM.yaml', 'googlefcm_list p t a:Ruleset/GoogleFCM.list',
  'googlecn_7 p y r:GoogleCN.yaml', 'googlecn_list p t a:GoogleCN.list',
  'steamcn_8 d y r:SteamCN.yaml', 'steamcn_list d t a:Ruleset/SteamCN.list',
  'bing_9 p y r:Bing.yaml', 'bing_list p t a:Bing.list',
  'onedrive_10 p y r:OneDrive.yaml', 'onedrive_list p t a:OneDrive.list',
  'microsoft_11 p y r:Microsoft.yaml', 'microsoft_list p t a:Microsoft.list',
  'apple_12 p y v:Apple.yaml', 'apple_list p t a:Apple.list',
  'telegram_13 p y r:Telegram.yaml', 'telegram_list p t a:Telegram.list',
  'openai_14 p y r:OpenAi.yaml', 'openai_list p t a:Ruleset/OpenAi.list',
  'ai_15 p t c:ai.list', 'copilot_16 p t c:Copilot.list',
  'githubcopilot_17 p t c:GithubCopilot.list', 'claude_18 p t c:Claude.list',
  'cloudflarecidr_19 p t c:CloudflareCIDR.list',
  'neteasemusic_20 d y r:NetEaseMusic.yaml', 'neteasemusic_list d t a:Ruleset/NetEaseMusic.list',
  'epic_21 p y r:Epic.yaml', 'epic_list p t a:Ruleset/Epic.list',
  'origin_22 p y r:Origin.yaml', 'origin_list p t a:Ruleset/Origin.list',
  'sony_23 p y r:Sony.yaml', 'sony_list p t a:Ruleset/Sony.list',
  'steam_24 p y r:Steam.yaml', 'steam_list p t a:Ruleset/Steam.list',
  'nintendo_25 p y r:Nintendo.yaml', 'nintendo_list p t a:Ruleset/Nintendo.list',
  'youtube_26 p y r:YouTube.yaml', 'youtube_list p t a:Ruleset/YouTube.list',
  'netflix_27 p y r:Netflix.yaml', 'netflix_list p t a:Ruleset/Netflix.list',
  'bahamut_28 p y r:Bahamut.yaml', 'bahamut_list p t a:Ruleset/Bahamut.list',
  'bilibilihmt_29 d y r:BilibiliHMT.yaml', 'bilibilihmt_list d t a:Ruleset/BilibiliHMT.list',
  'bilibili_30 d y r:Bilibili.yaml', 'bilibili_list d t a:Ruleset/Bilibili.list',
  'chinamedia_31 d t a:ChinaMedia.list', 'proxymedia_32 p t a:ProxyMedia.list',
  'emby_33 p t c:Emby.list', 'proxygfwlist_34 p y v:ProxyGFWlist.yaml',
  'proxygfwlist_list p t a:ProxyGFWlist.list', 'proxy_35 p t s:proxy.list', 'direct_36 d t s:direct.list',
  'chinaip_list d t a:ChinaIp.list', 'chinadomain_37 d t a:ChinaDomain.list',
  'chinacompanyip_38 d y v:ChinaCompanyIp.yaml ipcidr', 'chinacompanyip_list d t a:ChinaCompanyIp.list',
  'download_39 d t a:Download.list',
  'scki-fused-016-ad-domain r m f:scki-fused-016-ad-domain.mrs?scki=v6.0.36 domain',
  'scki-fused-016-ad-ipcidr r m f:scki-fused-016-ad-ipcidr.mrs?scki=v6.0.36 ipcidr',
  'scki-fused-016-ad-residual r y f:scki-fused-016-ad-residual.yaml?scki=v6.0.36 classical',
  'adobe_40 r t c:adobe.list', 'idm_41 r t c:IDM.list',
];
const RULE_SETS = SPEC.map((s) => {
  const p = s.split(' ');
  return { name: p[0], target: TGT[p[1]], format: FMT[p[2]], url: BASE[p[3][0]] + p[3].slice(2), behavior: p[4] };
});
const baseName = (u) => u.split('/').pop().split('?')[0].replace(/\.[^.]+$/, '').toLowerCase();
const MIRROR = new Set(
  RULE_SETS.filter((e) => e.format === 'yaml' && (e.behavior || 'classical') === 'classical').map((e) => baseName(e.url))
);

/* ---------------- 5) DNS ---------------- */
const CN_DNS = ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1', 'https://dns.alidns.com/dns-query', 'tls://dns.alidns.com'];
const DOH = {
  google: ['https://dns.google/dns-query', 'tls://dns.google'],
  cf: ['https://cloudflare-dns.com/dns-query', 'tls://one.one.one.one', 'tls://1dot1dot1dot1.cloudflare-dns.com'],
};
const DNS_HOSTS = {
  'dns.alidns.com': ['223.5.5.5', '223.6.6.6'], 'cloudflare-dns.com': ['1.1.1.1', '1.0.0.1'],
  'one.one.one.one': ['1.1.1.1', '1.0.0.1'], 'dns.google': ['8.8.8.8', '8.8.4.4'],
};
const LOCAL_FILTER = ['+.local', '+.lan', '+.arpa', 'localhost', 'time.*.com', 'ntp.*.com', '+.market.xiaomi.com'];

const overseasDns = () => {
  const g = on('Google DNS', false), c = on('Cloudflare DNS', true);
  if (!g && !c) console.warn('[warn] Google DNS / Cloudflare DNS 均关闭 → 海外 DNS 回退 Cloudflare');
  const list = [...(g ? DOH.google : []), ...((c || !g) ? DOH.cf : [])];
  return [...new Set(list)].map((s) => `${s}#${G.main}`);
};

const buildDns = (prevRaw) => {
  const prev = prevRaw && typeof prevRaw === 'object' ? prevRaw : {};
  const prevFilter = Array.isArray(prev['fake-ip-filter']) ? prev['fake-ip-filter'] : [];
  const prevPolicy = prev['nameserver-policy'] && typeof prev['nameserver-policy'] === 'object' ? prev['nameserver-policy'] : {};
  const dns = {
    ...prev, enable: true, ipv6: true, 'use-hosts': true, 'use-system-hosts': true, 'cache-algorithm': 'arc',
    'enhanced-mode': 'fake-ip', 'fake-ip-range': '198.18.0.1/15', 'fake-ip-range6': 'fc00::/18', 'respect-rules': true,
    'fake-ip-filter': [...new Set([
      ...prevFilter, `rule-set:${DIRECT_SET.name}`, 'rule-set:localareanetwork_2',
      'rule-set:direct_36', 'rule-set:chinamedia_31', ...LOCAL_FILTER,
    ])],
    'default-nameserver': ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1'],
    'proxy-server-nameserver': CN_DNS, 'direct-nameserver': CN_DNS, 'direct-nameserver-follow-policy': true,
    nameserver: overseasDns(),
    'nameserver-policy': {
      ...prevPolicy,
      [`rule-set:${DIRECT_SET.name}`]: CN_DNS, 'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': CN_DNS, 'rule-set:chinamedia_31': CN_DNS, 'rule-set:bilibili_30': CN_DNS,
    },
  };
  return { dns, hosts: DNS_HOSTS };
};

/* 用「实际生成的 rule-providers」清洗 DNS 引用（而不是静态白名单） */
const sanitizeDns = (dns, known) => {
  const keep = (v) => {
    if (typeof v !== 'string' || !/^rule-set:/i.test(v)) return true;
    const n = v.slice(9);
    if (known.has(n)) return true;
    console.warn(`[warn] DNS 引用了未生成的规则集，已移除: ${v}`);
    return false;
  };
  dns['fake-ip-filter'] = (dns['fake-ip-filter'] || []).filter(keep);
  const pol = {};
  for (const k of Object.keys(dns['nameserver-policy'] || {})) if (keep(k)) pol[k] = dns['nameserver-policy'][k];
  dns['nameserver-policy'] = pol;
};

const makeRng = () => {
  const seed = Math.floor(posNum(SHUFFLE_SEED, 0)) | 0;
  if (!seed) return Math.random;
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
};

/* ---------------- 6) 主流程 ---------------- */
const main = (rawConfig) => {
  syncBettbox();
  if (!rawConfig || typeof rawConfig !== 'object') return rawConfig;
  try {
    const adblock = on('广告拦截', true);
    const junkFilter = on('过滤信息节点', false);
    const ratioSplit = on('节点倍率动态分组', true);
    const regionSplit = on('地区动态分组', false);
    const autoOn = on(G.auto, true);
    const fbOn = on(G.fb, false);

    /* 1. 节点清洗 */
    const rawList = Array.isArray(rawConfig.proxies) ? rawConfig.proxies : [];
    const rawProv = rawConfig['proxy-providers'];
    const provNames = rawProv && typeof rawProv === 'object' && !Array.isArray(rawProv) ? Object.keys(rawProv) : [];
    const valid = rawList.filter((p) => p && typeof p.name === 'string');
    const kept = junkFilter ? valid.filter((p) => !isJunkProxy(p)) : valid;
    if (junkFilter && kept.length !== valid.length) {
      console.log(`[info] 垃圾节点屏蔽：过滤 ${valid.length - kept.length} 个，剩余 ${kept.length}`);
    }

    // 只把「即将真实创建」的组名当保留名，避免误丢与未创建组同名的节点
    const reserved = new Set([
      ...BUILTIN, G.main, G.final,
      autoOn && G.auto, fbOn && G.fb, adblock && G.ad,
      ratioSplit && G.ratio, ratioSplit && G.noRatio, ratioSplit && G.sepR,
      regionSplit && G.region, regionSplit && G.other, regionSplit && G.sepC,
    ].filter(Boolean));
    const seen = new Set(reserved), proxies = [];
    for (const p of kept) {
      if (seen.has(p.name)) { console.warn(`[warn] 跳过重名/保留名节点: ${p.name}`); continue; }
      seen.add(p.name); proxies.push(p);
    }
    const names = proxies.map((p) => p.name);
    const hasNodes = names.length > 0, hasAny = hasNodes || provNames.length > 0;
    const withUse = (g) => (provNames.length ? Object.assign({ use: provNames }, g) : g);

    /* 2. 倍率子组 */
    const rType = on('倍率分组自动测速', true) ? 'url-test' : 'select';
    const rMap = new Map(), noRatio = [];
    if (ratioSplit) for (const n of names) { const r = ratioOf(n); if (r === null) noRatio.push(n); else pushTo(rMap, String(r), n); }
    const subs = [];
    rMap.forEach((list, k) => subs.push({ r: parseFloat(k), g: testGroup(`倍率 x${k}`, list, rType) }));
    if (noRatio.length) subs.push({ r: 1, g: testGroup(G.noRatio, noRatio, rType) });
    subs.sort((a, b) => a.r - b.r);
    const ratioGroups = subs.map((s) => s.g);
    const ratioTop = ratioGroups.length ? { name: G.ratio, type: 'select', proxies: ratioGroups.map((g) => g.name) } : null;

    /* 3. 地区子组 */
    const cType = on('地区分组自动测速', false) ? 'url-test' : 'select';
    const cMap = new Map();
    if (regionSplit) for (const n of names) pushTo(cMap, regionOf(n), n);
    const regionGroups = [];
    if (regionSplit) {
      for (const r of REGIONS) { const l = cMap.get(r[0]); if (l && l.length) regionGroups.push(testGroup(r[0], l, cType)); }
      const o = cMap.get(G.other); if (o && o.length) regionGroups.push(testGroup(G.other, o, cType));
    }
    const regionTop = regionGroups.length ? { name: G.region, type: 'select', proxies: regionGroups.map((g) => g.name) } : null;

    /* 4. 自动选择 / 故障转移候选 */
    let cand = names;
    if (hasNodes) {
      const f = names.filter((n) => { const r = ratioOf(n); return r === null || r <= MAX_R; });
      if (f.length) cand = f; else console.warn(`[warn] 全部节点倍率 > ${MAX_R}，自动选择回退全量`);
      if (on('自动测速数量限制', false) && cand.length > MAX_N) {
        const pool = cand.slice(), rng = makeRng();          // 拷贝后再打乱，绝不改原数组
        for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
        cand = pool.slice(0, MAX_N);
      }
    }

    /* 5. 策略组 */
    const groups = [];
    groups.push(withUse({
      name: G.main, type: 'select',
      proxies: [autoOn && hasAny && G.auto, fbOn && hasAny && G.fb, ratioTop && G.ratio, regionTop && G.region,
        ...(hasNodes ? names : ['DIRECT'])].filter(Boolean),
    }));
    if (autoOn && hasAny) {
      groups.push(withUse({ name: G.auto, type: 'url-test', proxies: cand, url: T.url, interval: T.interval, timeout: T.timeout, tolerance: T.tolerance }));
    }
    groups.push({
      name: G.final, type: 'select',
      proxies: [G.main, ratioTop && G.ratio, regionTop && G.region, autoOn && hasAny && G.auto, fbOn && hasAny && G.fb, 'DIRECT', 'REJECT'].filter(Boolean),
    });
    if (adblock) groups.push({ name: G.ad, type: 'select', proxies: ['REJECT', 'DIRECT', G.main] });
    if (fbOn && hasAny) {
      groups.push(withUse({ name: G.fb, type: 'fallback', proxies: cand, url: T.url, interval: T.interval, timeout: T.timeout }));
    }
    if (ratioGroups.length) groups.push(sepGroup(G.sepR), ratioTop, ...ratioGroups);
    if (regionGroups.length) groups.push(sepGroup(G.sepC), regionTop, ...regionGroups);

    /* 6. 规则 → 反查 providers → 清洗 DNS */
    /* 顺序：全部规则集 → 保底① manual_direct → 保底② manual_proxy → MATCH（MATCH 必须最后） */
    const rules = [];
    for (const e of RULE_SETS) {
      if (e.target === 'proxy' && !ENABLE_PROXY_RULESETS) continue;
      if (e.target === 'reject' && !adblock) continue;
      if (DEDUPE_MIRROR_RULESETS && e.format === 'text' && MIRROR.has(baseName(e.url))) continue;
      const target = e.target === 'proxy' ? G.main : (e.target === 'reject' ? G.ad : 'DIRECT');
      rules.push(`RULE-SET,${e.name},${target}${e.behavior === 'ipcidr' && NO_RESOLVE_IPCIDR ? ',no-resolve' : ''}`);
    }
    rules.push(`RULE-SET,${DIRECT_SET.name},DIRECT`);
    rules.push(`RULE-SET,${PROXY_SET.name},${G.main}`);
    rules.push(`MATCH,${G.final}`);

    const used = new Set();
    for (const r of rules) { const m = /^RULE-SET,([^,]+),/.exec(r); if (m) used.add(m[1]); }
    const providers = {
      [DIRECT_SET.name]: { type: 'http', behavior: 'domain', format: 'text', url: DIRECT_SET.url, path: `./ruleset/${DIRECT_SET.name}.list`, interval: 3600 },
      [PROXY_SET.name]: { type: 'http', behavior: 'domain', format: 'text', url: PROXY_SET.url, path: `./ruleset/${PROXY_SET.name}.list`, interval: 3600 },
    };
    for (const e of RULE_SETS) {
      if (!used.has(e.name)) continue;
      const ext = e.format === 'mrs' ? 'mrs' : (e.format === 'text' ? 'list' : 'yaml');
      providers[e.name] = { type: 'http', behavior: e.behavior || 'classical', format: e.format, url: e.url, path: `./ruleset/${e.name}.${ext}`, interval: 86400 };
    }

    const d = buildDns(rawConfig.dns);
    sanitizeDns(d.dns, new Set(Object.keys(providers)));

    /* 7. 一次性落盘（中途抛错不会留下半改状态） */
    Object.assign(rawConfig, {
      proxies,
      'proxy-groups': groups,
      rules,
      'rule-providers': providers,
      dns: d.dns,
      hosts: Object.assign({}, rawConfig.hosts && typeof rawConfig.hosts === 'object' ? rawConfig.hosts : {}, d.hosts),
      mode: 'rule', 'unified-delay': true, 'tcp-concurrent': true, ipv6: true,
    });
    return rawConfig;
  } catch (err) {
    console.error('[error] 覆写异常，原配置保持不变:', err);
    return rawConfig;
  }
};

/* ---------------- 7) 内置自检 / 基准（默认不执行，无外部依赖） ---------------- */
const diagnose = (mode) => {
  const lines = [];
  let pass = 0, fail = 0;
  const say = (s) => { lines.push(String(s)); };
  const ok = (cond, msg) => { if (cond) pass++; else fail++; say((cond ? 'PASS  ' : 'FAIL  ') + msg); };
  const nowMs = () => (typeof process !== 'undefined' && process.hrtime && typeof process.hrtime.bigint === 'function')
    ? Number(process.hrtime.bigint()) / 1e6 : Date.now();

  const snapshot = {};
  Object.keys(ruleOptionsEnable).forEach((k) => { snapshot[k] = ruleOptionsEnable[k]; });
  const restore = () => { Object.keys(snapshot).forEach((k) => { ruleOptionsEnable[k] = snapshot[k]; }); syncBettbox(); };
  const reset = () => {
    ruleOptionsEnable['过滤信息节点'] = false;
    ruleOptionsEnable['广告拦截'] = true;
    ruleOptionsEnable['地区动态分组'] = false;
    ruleOptionsEnable[G.auto] = true;
    ruleOptionsEnable[G.fb] = false;
  };
  const NAMES = ['香港 IPLC 01', '日本 IPLC 02 x2', '美国 IPLC 03 x5', '新加坡 IPLC 04', '剩余流量：102.4 GB'];
  const mk = (list) => ({
    proxies: list.map((n, i) => ({ name: n, type: 'ss', server: 's' + i + '.example.net', port: 443, cipher: 'aes-128-gcm', password: 'x' })),
    'proxy-groups': [], rules: [], dns: {},
  });

  try {
    /* ---- 基准：垃圾判定等价性 + 耗时 ---- */
    if (mode !== 'check') {
      const junkSeed = ['剩余流量：102.4 GB', '套餐到期：2025-01-01', '官网：https://a.com', '距离下次重置还有 3 天',
        '重要公告：节点维护', '----- VIP 专线 -----', '【日本节点】', 'https://t.me/xxx', 'Traffic: 12 GB',
        'expire: 2025-06-01', 'tg群 @abcdef', '@abcdef', 'https://www.abc.com', 'abc.xyz', '2024-05-01', '12.5 GB'];
      const goodSeed = [];
      for (let i = 0; i < 4000; i++) {
        goodSeed.push(['香港', '日本', '美国', '新加坡', '英国'][i % 5] + ' IPLC ' + ('000' + i).slice(-4) + (i % 7 ? '' : ' x2'));
      }
      const corpus = junkSeed.concat(goodSeed);
      const naive = (n) => { const c = cleanName(n); return !c || JUNK_CS.some((r) => r.test(c)) || JUNK_CI.some((r) => r.test(c)); };
      let mism = 0;
      for (const n of corpus) if (naive(n) !== isJunkName(n)) { mism++; say('[MISMATCH] ' + JSON.stringify(n)); }
      ok(mism === 0, 'B0 合并正则与逐条判定等价（语料 ' + corpus.length + ' 条，0 处不一致）');

      const loop = (fn) => { let c = 0; const t0 = nowMs(); for (const n of corpus) if (fn(n)) c++; return { ms: nowMs() - t0, hit: c }; };
      const r1 = loop(naive), r2 = loop(isJunkName);
      say('BENCH 垃圾判定：逐条 ' + r1.ms.toFixed(2) + 'ms（命中 ' + r1.hit + '）→ 合并 ' + r2.ms.toFixed(2) + 'ms（命中 ' + r2.hit + '），约 ' + (r1.ms / Math.max(r2.ms, 0.0001)).toFixed(1) + 'x');
      say('BENCH regex.test 次数/节点：' + (JUNK_CS.length + JUNK_CI.length) + ' → 2');

      reset();
      ruleOptionsEnable['过滤信息节点'] = false;
      let t0 = nowMs(); const eA = main(mk(corpus)); const msa = nowMs() - t0;
      ruleOptionsEnable['过滤信息节点'] = true;
      t0 = nowMs(); const eB = main(mk(corpus)); const msb = nowMs() - t0;
      say('BENCH main() 不过滤 ' + msa.toFixed(2) + 'ms｜过滤+分组 ' + msb.toFixed(2) + 'ms');
      say('BENCH 输出：节点 ' + eB.proxies.length + '｜策略组 ' + eB['proxy-groups'].length + '｜规则 ' + eB.rules.length + '｜rule-providers ' + Object.keys(eB['rule-providers']).length);
      say('BENCH 镜像规则集（DEDUPE_MIRROR_RULESETS=true 可跳过）：' + MIRROR.size + ' 个');
      void eA;
    }

    /* ---- A. 默认行为 ---- */
    reset();
    const cfg0 = main(mk(NAMES));
    const nodeSet = new Set(cfg0.proxies.map((p) => p.name));
    ok(cfg0.proxies.length === 5, 'A1 过滤默认关闭：5 个节点全部保留');
    ok(nodeSet.has('香港 IPLC 01') && nodeSet.has('日本 IPLC 02 x2') && nodeSet.has('美国 IPLC 03 x5'), 'A2 正常节点不被误杀');
    const lastIdx = cfg0.rules.length - 1;
    ok(cfg0.rules[lastIdx - 2] === `RULE-SET,${DIRECT_SET.name},DIRECT`
      && cfg0.rules[lastIdx - 1] === `RULE-SET,${PROXY_SET.name},${G.main}`
      && cfg0.rules[lastIdx] === `MATCH,${G.final}`,
      'A3 两条保底规则位于规则末尾（manual_direct→DIRECT、manual_proxy→默认代理），MATCH 最后');
    ok(cfg0.mode === 'rule' && cfg0['unified-delay'] === true && cfg0['tcp-concurrent'] === true && cfg0.ipv6 === true, 'A5 基础配置落位');
    ok(cfg0.dns['enhanced-mode'] === 'fake-ip' && cfg0.dns['respect-rules'] === true, 'A6 DNS fake-ip + respect-rules');
    const auto0 = cfg0['proxy-groups'].filter((g) => g.name === G.auto)[0];
    ok(!!auto0 && auto0.type === 'url-test', 'A7 自动选择组存在且为 url-test');
    ok(!!auto0 && auto0.proxies.indexOf('美国 IPLC 03 x5') === -1 && auto0.proxies.indexOf('日本 IPLC 02 x2') !== -1, 'A8 倍率上限 2 生效（x5 排除，x2 保留）');
    ok(cfg0['proxy-groups'].some((g) => g.name === G.ratio), 'A9 倍率总组存在');
    ok(cfg0['proxy-groups'].some((g) => g.name === '倍率 x2') && cfg0['proxy-groups'].some((g) => g.name === G.noRatio), 'A10 倍率子组按名生成');
    ok(!!cfg0['rule-providers'][DIRECT_SET.name] && cfg0['rule-providers'][DIRECT_SET.name].url === DIRECT_SET.url, 'A11 manual_direct provider URL 已用 /rules/ 新地址');
    ok(!!cfg0['rule-providers'][PROXY_SET.name] && cfg0['rule-providers'][PROXY_SET.name].url === PROXY_SET.url, 'A12 manual_proxy provider 已生成');

    /* ---- B. 垃圾过滤开关 ---- */
    reset(); ruleOptionsEnable['过滤信息节点'] = true;
    const cfg1 = main(mk(NAMES));
    ok(cfg1.proxies.length === 4 && !cfg1.proxies.some((p) => /剩余流量/.test(p.name)), 'B1 过滤开启：信息节点被移除');
    ok(cfg1.proxies.some((p) => p.name === '香港 IPLC 01'), 'B2 过滤开启：正常节点保留');

    /* ---- C. 广告拦截开关（防 Bug #4 回归） ---- */
    reset(); ruleOptionsEnable['广告拦截'] = false;
    const cfg2 = main(mk(NAMES));
    const prov2 = new Set(Object.keys(cfg2['rule-providers']));
    ok(cfg2.rules.filter((r) => r.slice(-G.ad.length - 1) === ',' + G.ad).length === 0, 'C1 广告拦截关闭：无 reject 规则');
    ok(!cfg2['proxy-groups'].some((g) => g.name === G.ad), 'C2 广告拦截关闭：不创建该组');
    ok(!Array.from(prov2).some((k) => /scki-fused-0(10|16)-ad/.test(k)), 'C3 广告拦截关闭：ad 规则集不生成');
    ok(Array.from(prov2).every((k) => cfg2.rules.some((r) => r.indexOf('RULE-SET,' + k + ',') === 0)), 'C4 生成的 providers 全部被规则引用（无孤儿）');

    /* ---- D. 地区分组开关 ---- */
    reset(); ruleOptionsEnable['地区动态分组'] = true;
    const cfg3 = main(mk(NAMES));
    ok(cfg3['proxy-groups'].some((g) => g.name === G.region) && cfg3['proxy-groups'].some((g) => g.name === '🇭🇰 香港'), 'D1 地区分组与子组生成');
    ok(cfg3['proxy-groups'].some((g) => g.name === G.other), 'D2 识别不出地区的节点进入「其他」组');

    /* ---- E. 引用完整性 ---- */
    const prov = new Set(Object.keys(cfg3['rule-providers']));
    const gset = new Set(cfg3['proxy-groups'].map((g) => g.name));
    const nset = new Set(cfg3.proxies.map((p) => p.name));
    const bset = new Set(BUILTIN);
    const badRule = [], badGroup = [], badDns = [];
    for (const r of cfg3.rules) {
      const m = /^RULE-SET,([^,]+),/.exec(r);
      if (m && !prov.has(m[1])) badRule.push(m[1]);
      if (r.indexOf('RULE-SET,') === 0) {
        const parts = r.split(',');
        const tgt = r.slice(-11) === ',no-resolve' ? parts[parts.length - 2] : parts[parts.length - 1];
        if (!gset.has(tgt) && !bset.has(tgt)) badGroup.push(tgt);
      }
    }
    for (const g of cfg3['proxy-groups']) for (const n of g.proxies || []) if (!gset.has(n) && !nset.has(n) && !bset.has(n)) badGroup.push(n);
    for (const k of Object.keys(cfg3.dns['nameserver-policy'])) if (/^rule-set:/i.test(k) && !prov.has(k.slice(9))) badDns.push(k);
    for (const f of cfg3.dns['fake-ip-filter']) if (typeof f === 'string' && /^rule-set:/i.test(f) && !prov.has(f.slice(9))) badDns.push(f);
    ok(badRule.length === 0, 'E1 rules 引用的规则集全部已生成' + (badRule.length ? ' → ' + badRule.join(',') : ''));
    ok(badGroup.length === 0, 'E2 策略组引用无悬空' + (badGroup.length ? ' → ' + badGroup.join(',') : ''));
    ok(badDns.length === 0, 'E3 DNS 引用无悬空' + (badDns.length ? ' → ' + badDns.join(',') : ''));
    ok(cfg3['proxy-groups'].length === gset.size, 'E4 策略组无重名');
    ok(cfg3.proxies.length === nset.size, 'E5 节点无重名');

    /* ---- F. 幂等性 + 异常兜底 ---- */
    const once = JSON.stringify(main(mk(NAMES)).rules);
    const twice = JSON.stringify(main(main(mk(NAMES))).rules);
    ok(once === twice, 'F1 连续执行两次规则结果一致（幂等）');
    ok(main(null) === null && main({})['proxy-groups'].length > 0, 'F2 空/异常输入不崩');

    /* ---- G. 数据完整性 ---- */
    ok(RULE_SETS.length === 71, 'G1 规则集清单 71 条（实际 ' + RULE_SETS.length + '）');
    ok(JUNK_CS.length + JUNK_CI.length === 72, 'G2 垃圾正则 72 条（实际 ' + (JUNK_CS.length + JUNK_CI.length) + '）');
  } catch (err) {
    say('[error] 自检内部异常: ' + (err && err.message ? err.message : String(err)));
    fail++;
  } finally {
    restore();
  }

  const text = lines.join('\n');
  if (typeof console !== 'undefined' && console.log) console.log(text);
  return { pass: pass, fail: fail, text: text };
};

/* ---------------- 8) 导出与入口 ---------------- */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    main, Compatible_With_Bettbox, ruleOptionsEnable, diagnose,
    __test: { isJunkName, isJunkProxy, ratioOf, regionOf, cleanName, JUNK_CS, JUNK_CI, RULE_SETS, MIRROR, baseName, DIRECT_SET, PROXY_SET },
  };
}

if (RUN_DIAGNOSTICS_ON_LOAD) diagnose();

// Node 直接运行本文件：node 西瓜的脚本.js  → 自动跑自检；客户端导入时该分支不生效，零副作用
const IS_CLI = (typeof module !== 'undefined' && module.exports && typeof require === 'function'
  && typeof require.main === 'object' && require.main === module);
if (IS_CLI) {
  const res = diagnose();
  if (res.fail > 0 && typeof process !== 'undefined') process.exitCode = 1;
}
