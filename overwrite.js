'use strict';

/* ---------------- 1) 参数与开关 ---------------- */
const T = { url: 'http://www.gstatic.com/generate_204', timeout: 2000, interval: 7200, tolerance: 0 };
const MAX_RATIO = 2;                   // 自动选择/故障转移 倍率上限
const MAX_NODES = 10;                  // 自动测速随机抽样上限
const SHUFFLE_SEED = 0;                // 0=真随机；正整数=可复现
const ENABLE_PROXY_RULESETS = true;    // 是否启用「走代理」类规则集
const DEDUPE_MIRROR_RULESETS = false;  // false=每条链接各自成一条规则（推荐）；true=跳过与同名 .yaml 重复的 .list
const NO_RESOLVE_IPCIDR = false;       // true=ipcidr 规则集追加 no-resolve（省匹配期 DNS 解析）

const G = {
  main: '🚀 节点选择', ad: '🚫 广告拦截', final: '🐟 漏网之鱼', ratio: '📊 节点倍率',
  noRatio: '无标识 x1', auto: '⚡ 自动选择', fb: '故障转移',
  sepR: '——倍率——', sepC: '——国家——', region: '🌍 地区选择', other: '🌐 其他',
};
const BUILTIN = ['DIRECT', 'REJECT', 'REJECT-DROP', 'COMPATIBLE', 'PASS', 'PASS-RULE', 'GLOBAL'];

const ruleOptionsEnable = {
  [G.auto]: true,
  [G.fb]: false,
  自动测速数量限制: false,
  广告拦截: true,
  过滤信息节点: false,
  节点倍率动态分组: true,
  倍率分组自动测速: true,
  地区动态分组: false,
  地区分组自动测速: false,
  'Google DNS': false,
  'Cloudflare DNS': true,
};

const Compatible_With_Bettbox = { ruleOptionsEnable: true, policyGroupOptions: [] };
const syncBettbox = () => { Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable); };
syncBettbox();

const on = (k, dflt) => {
  const v = ruleOptionsEnable[k];
  if (typeof v === 'boolean') return v;
  // [FIX-11] 数字 0/1 也认
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'on' || s === 'yes' || s === '开';
  }
  return dflt === undefined ? true : !!dflt;
};
const posNum = (v, dflt) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : dflt);
const MAX_R = posNum(MAX_RATIO, 2);
const MAX_N = Math.floor(posNum(MAX_NODES, 10)); // [FIX-5] 回退值与 MAX_NODES 注释一致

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

// 合并成 2 个正则：每节点 72 次 test → 2 次（均无 g 标志，无 lastIndex 状态，语义等价）
// [FIX-13] 合并构造加兜底：万一某个分支写坏，退化回逐条匹配而不是整个脚本加载即崩
const mergeRegex = (list, flags) => {
  try {
    return new RegExp(list.map((r) => r.source).join('|'), flags);
  } catch (e) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[warn] 合并正则构造失败，回退逐条匹配: ' + (e && e.message));
    return null;
  }
};
const JUNK_RE = [mergeRegex(JUNK_CS, ''), mergeRegex(JUNK_CI, 'i')];
const JUNK_SERVERS = new Set(['example.com', 'example.org', 'your-server', 'your_server', '127.0.0.1', '0.0.0.0', '::1', 'localhost']);

const cleanName = (s) => String(s == null ? '' : s).replace(/[\u200b-\u200f\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').trim();
const isJunkName = (name) => {
  const n = cleanName(name);
  if (!n) return true;
  if (JUNK_RE[0] && JUNK_RE[1]) return JUNK_RE[0].test(n) || JUNK_RE[1].test(n);
  return JUNK_CS.some((r) => r.test(n)) || JUNK_CI.some((r) => r.test(n));
};
// [FIX-1] 原来用 `|`（按位或）连接条件，返回 0/1/2 数字而非布尔值；改为 || 并显式 return
const isJunkProxy = (p) => {
  if (!p || typeof p.name !== 'string') return true;
  if (typeof p.server === 'string' && JUNK_SERVERS.has(p.server.trim().toLowerCase())) return true;
  return isJunkName(p.name);
};

/* ---------------- 3) 工具 ---------------- */
const pushTo = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };

// [FIX-2] 原来用 `|` 连接三次 match → 数组按位或被转成 0 → 恒返回 null，倍率体系整体失效
const ratioOf = (name) => {
  const n = String(name == null ? '' : name)
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/．/g, '.');
  const m = n.match(/(?:^|[^A-Za-z0-9])[xX×*Ｘｘ]\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9])/)
    || n.match(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*[xX×*Ｘｘ](?![A-Za-z0-9])/)
    || n.match(/(\d+(?:\.\d+)?)\s*倍/);
  if (!m) return null;
  const r = parseFloat(m[1]);
  return Number.isFinite(r) && r > 0 ? r : null; // 不认 x0 / NaN，避免生成「倍率 x0」脏组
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

// [FIX-3] 先把「数字+流量单位 / 数字+倍」剥掉，否则 "102.4 GB" 会命中 GB 被误判成英国
const regionKey = (name) => String(name == null ? '' : name)
  .replace(/\d+(?:\.\d+)?\s*(?:gb|tb|mb|kb|g|t|m|k)(?![a-z])/gi, ' ')
  .replace(/\d+(?:\.\d+)?\s*倍/g, ' ');
const regionOf = (name) => {
  const k = regionKey(name);
  for (const r of REGIONS) if (r[1].test(k)) return r[0];
  return G.other;
};

const testGroup = (name, proxies, type) => ({
  name, type, proxies,
  ...(type === 'url-test' ? { url: T.url, interval: T.interval, timeout: T.timeout, tolerance: T.tolerance } : {}),
});
const sepGroup = (name) => ({ name, type: 'select', proxies: [G.main] });

const makeRng = () => {
  const seed = Math.floor(posNum(SHUFFLE_SEED, 0)) | 0;
  if (!seed) return Math.random;
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
};

/* ---------------- 4) 规则集清单（一条规则 = 一条链接，名称 = 文件名） ---------------- */
const DIRECT_SET_URL = 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/rules/direct-domains.txt';
// [新增] 广告拦截误判救回规则集：内部域名全部走默认代理（G.main），用于被广告规则误伤时仍可访问
const PROXY_SET_URL = 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/rules/proxy-domains.txt';

const FORMAT_BY_EXT = { yaml: 'yaml', yml: 'yaml', list: 'text', txt: 'text', mrs: 'mrs' };
const EXT_BY_FORMAT = { yaml: 'yaml', text: 'list', mrs: 'mrs' };

const fileNameOf = (url) => String(url).split('?')[0].split('#')[0].split('/').pop();
const baseNameOf = (url) => fileNameOf(url).replace(/\.[^.]+$/, '');
const extOf = (url) => (fileNameOf(url).split('.').pop() || '').toLowerCase();
const formatOf = (url) => FORMAT_BY_EXT[extOf(url)] || 'text';
const setBaseKey = (url) => baseNameOf(url).toLowerCase(); // 仅用于镜像判重，不用于命名

/* 71 条与原脚本一一对应、顺序即规则优先级，请勿随意调整顺序 */
const RULE_SET_DEFS = [
  /* —— 通用 / 系统 / 局域网 —— */
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/PlayStore.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/CFnat.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/LocalAreaNetwork.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/UnBan.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanAD.list', target: 'reject' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanProgramAD.list', target: 'reject' },
  /* —— 广告融合规则集（scki-fused-010） —— */
  { url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-010-ad-domain.mrs?scki=v6.0.36', target: 'reject', behavior: 'domain' },
  { url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-010-ad-ipcidr.mrs?scki=v6.0.36', target: 'reject', behavior: 'ipcidr' },
  { url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-010-ad-residual.yaml?scki=v6.0.36', target: 'reject', behavior: 'classical' },
  /* —— Google 系 —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/GoogleFCM.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/GoogleFCM.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/GoogleCN.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/GoogleCN.list', target: 'proxy' },
  /* —— 游戏 / 国内直连 —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/SteamCN.yaml', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/SteamCN.list', target: 'direct' },
  /* —— Bing / OneDrive —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bing.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Bing.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/OneDrive.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/OneDrive.list', target: 'proxy' },
  /* —— Microsoft / Apple —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Microsoft.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Microsoft.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Apple.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Apple.list', target: 'proxy' },
  /* —— Telegram —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Telegram.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Telegram.list', target: 'proxy' },
  /* —— OpenAI / AI —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/OpenAi.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/OpenAi.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/ai.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/Copilot.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/GithubCopilot.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/Claude.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/CloudflareCIDR.list', target: 'proxy' },
  /* —— 音乐 —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/NetEaseMusic.yaml', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/NetEaseMusic.list', target: 'direct' },
  /* —— Epic / Origin —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Epic.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Epic.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Origin.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Origin.list', target: 'proxy' },
  /* —— Sony / Steam —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Sony.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Sony.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Steam.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Steam.list', target: 'proxy' },
  /* —— Nintendo / YouTube / Netflix —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Nintendo.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Nintendo.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/YouTube.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/YouTube.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Netflix.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Netflix.list', target: 'proxy' },
  /* —— 巴哈姆特 / B 站 —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bahamut.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Bahamut.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/BilibiliHMT.yaml', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/BilibiliHMT.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/Ruleset/Bilibili.yaml', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Bilibili.list', target: 'direct' },
  /* —— 国内媒体 / 代理媒体 / 流媒体 —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaMedia.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ProxyMedia.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/Emby.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/ProxyGFWlist.yaml', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/ProxyGFWlist.list', target: 'proxy' },
  /* —— ShellClash 通用代理 / 直连 —— */
  { url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/proxy.list', target: 'proxy' },
  { url: 'https://raw.githubusercontent.com/UlinoyaPed/ShellClash/dev/lists/direct.list', target: 'direct' },
  /* —— 国内 IP / 域名 / 企业 CIDR —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaIp.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaDomain.list', target: 'direct' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Providers/ChinaCompanyIp.yaml', target: 'direct', behavior: 'ipcidr' },
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/ChinaCompanyIp.list', target: 'direct' },
  /* —— 下载 —— */
  { url: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Download.list', target: 'direct' },
  /* —— 广告融合规则集（scki-fused-016） —— */
  { url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-016-ad-domain.mrs?scki=v6.0.36', target: 'reject', behavior: 'domain' },
  { url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-016-ad-ipcidr.mrs?scki=v6.0.36', target: 'reject', behavior: 'ipcidr' },
  { url: 'https://raw.githubusercontent.com/IvanSolis1989/Smart-Config-Kit/main/rulesets/generated/fused/mihomo/scki-fused-016-ad-residual.yaml?scki=v6.0.36', target: 'reject', behavior: 'classical' },
  /* —— 广告（ACL4SSR 系） —— */
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/adobe.list', target: 'reject' },
  { url: 'https://raw.githubusercontent.com/cmliu/ACL4SSR/refs/heads/main/Clash/IDM.list', target: 'reject' },
];

/*
 * 名称规则（本次要求的核心）：
 *   name = 链接里的文件名（去扩展名，保留原始大小写），不再用 xxxx_6 / xxxx_list 这类拼接名；
 *   同名不同格式（X.yaml 与 X.list 是一对镜像，两条链接各自独立成规则）时，
 *   后者追加 _扩展名 区分（如 GoogleFCM / GoogleFCM_list），绝不合并成一条。
 */
const buildRuleSets = (defs, reserved) => {
  const used = new Set((reserved || []).map((n) => String(n).toLowerCase()));
  const out = [];
  for (const d of defs) {
    const base = baseNameOf(d.url);
    const ext = extOf(d.url);
    let name = base;
    if (used.has(name.toLowerCase())) {
      name = `${base}_${ext}`;
      let i = 2;
      while (used.has(name.toLowerCase())) name = `${base}_${ext}${i++}`;
    }
    used.add(name.toLowerCase());
    out.push({ name, target: d.target, behavior: d.behavior || 'classical', format: d.format || formatOf(d.url), url: d.url });
  }
  return out;
};

const DIRECT_SET = buildRuleSets([{ url: DIRECT_SET_URL, target: 'direct', behavior: 'domain' }])[0];
const RULE_SETS = buildRuleSets(RULE_SET_DEFS, [DIRECT_SET.name]);
// [新增] proxy-domains.txt：behavior=domain（+. 前缀等价 DOMAIN-SUFFIX），target=proxy（走默认代理）
const PROXY_SET = buildRuleSets([{ url: PROXY_SET_URL, target: 'proxy', behavior: 'domain' }])[0];

// 按「链接里的文件名」反查规则集（DNS 引用、镜像判重都靠它，避免任何硬编码名）
const findSetByFile = (file) => {
  const key = String(file).toLowerCase();
  let i;
  for (i = 0; i < RULE_SETS.length; i++) if (fileNameOf(RULE_SETS[i].url).toLowerCase() === key) return RULE_SETS[i];
  if (fileNameOf(DIRECT_SET.url).toLowerCase() === key) return DIRECT_SET;
  if (fileNameOf(PROXY_SET.url).toLowerCase() === key) return PROXY_SET;
  return null;
};
// 同名 .yaml / .list 镜像（仅在 DEDUPE_MIRROR_RULESETS=true 时才允许跳过 .list）
const MIRROR = new Set(
  RULE_SETS.filter((e) => e.format === 'yaml' && e.behavior === 'classical').map((e) => setBaseKey(e.url))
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

/*
 * [FIX-4] DNS 里的 rule-set:xxx 全部按「文件名 → 实际生成的规则集名」解析：
 *   1) 规则集按文件名改名后，这里自动跟着变，不会悬空；
 *   2) 只引用 known 里确实生成过的规则集（例如 DEDUPE_MIRROR_RULESETS 生效时），
 *      不会再出现"写进 DNS 又被 sanitizeDns 静默删掉"的隐性失效。
 */
const buildDns = (prevRaw, known) => {
  const prev = prevRaw && typeof prevRaw === 'object' && !Array.isArray(prevRaw) ? prevRaw : {};
  const prevFilter = Array.isArray(prev['fake-ip-filter']) ? prev['fake-ip-filter'] : [];
  // [FIX-12] nameserver-policy 为数组时不能当对象展开
  const prevPolicy = prev['nameserver-policy'] && typeof prev['nameserver-policy'] === 'object' && !Array.isArray(prev['nameserver-policy'])
    ? prev['nameserver-policy'] : {};

  const refOf = (file) => {
    const e = findSetByFile(file);
    if (!e || !known || !known.has(e.name)) return null;
    return `rule-set:${e.name}`;
  };
  const refLan = refOf('LocalAreaNetwork.list');
  const refDirectList = refOf('direct.list');
  const refChinaMedia = refOf('ChinaMedia.list');
  const refBilibili = refOf('Bilibili.yaml') || refOf('Bilibili.list');
  const directRefs = [refOf(fileNameOf(DIRECT_SET.url)), refLan, refDirectList, refChinaMedia].filter(Boolean);

  const policy = Object.assign({}, prevPolicy);
  for (const k of directRefs) policy[k] = CN_DNS;
  if (refLan) policy[refLan] = 'system';           // 局域网走系统 DNS
  if (refBilibili) policy[refBilibili] = CN_DNS;

  const dns = {
    ...prev, enable: true, ipv6: true, 'use-hosts': true, 'use-system-hosts': true, 'cache-algorithm': 'arc',
    'enhanced-mode': 'fake-ip', 'fake-ip-range': '198.18.0.1/15', 'fake-ip-range6': 'fc00::/18', 'respect-rules': true,
    'fake-ip-filter': [...new Set([...prevFilter, ...directRefs, ...LOCAL_FILTER])],
    'default-nameserver': ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1'],
    'proxy-server-nameserver': CN_DNS, 'direct-nameserver': CN_DNS, 'direct-nameserver-follow-policy': true,
    nameserver: overseasDns(),
    'nameserver-policy': policy,
  };
  return { dns, hosts: DNS_HOSTS };
};

/* 用「实际生成的 rule-providers」清洗 DNS 引用（现在是兜底，正常情况下不会触发告警） */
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
  const keys = Object.keys(dns['nameserver-policy'] || {});
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (keep(k)) pol[k] = dns['nameserver-policy'][k];
  }
  dns['nameserver-policy'] = pol;
};

/* ---------------- 6) 主流程 ---------------- */
const main = (rawConfig) => {
  syncBettbox();
  // [FIX-12] 数组/非对象输入原样返回，不往下走
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    console.warn('[warn] 传入的配置不是对象，原样返回');
    return rawConfig;
  }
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
    if (valid.length !== rawList.length) console.warn(`[warn] 丢弃 ${rawList.length - valid.length} 个缺少 name 的节点`);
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

    // [FIX-7] 去重键用 cleanName 后的名字：只差空格/零宽字符的重复名会让内核直接报 proxy 重名
    const seen = new Set();
    reserved.forEach((n) => seen.add(cleanName(String(n))));
    const proxies = [];
    for (const p of kept) {
      const key = cleanName(p.name);
      if (!key) { console.warn('[warn] 跳过空名节点: ' + JSON.stringify(p.name)); continue; }
      if (seen.has(key)) { console.warn(`[warn] 跳过重名/保留名节点: ${p.name}`); continue; }
      seen.add(key);
      proxies.push(p);
    }
    const names = proxies.map((p) => p.name);
    const hasNodes = names.length > 0, hasAny = hasNodes || provNames.length > 0;
    const withUse = (g) => (provNames.length ? Object.assign({ use: provNames }, g) : g);

    // [FIX-9] 动态子组名统一在这里分配，天然避开节点名，父组一律引用 g.name
    const takenKey = new Set(names.map((n) => cleanName(n)));
    const freshName = (base) => {
      let name = base, i = 2;
      while (takenKey.has(cleanName(name))) name = `${base}_${i++}`;
      takenKey.add(cleanName(name));
      return name;
    };

    /* 2. 倍率子组 */
    const rType = on('倍率分组自动测速', true) ? 'url-test' : 'select';
    const rMap = new Map(), noRatio = [];
    if (ratioSplit) for (const n of names) { const r = ratioOf(n); if (r === null) noRatio.push(n); else pushTo(rMap, String(r), n); }
    const subs = [];
    rMap.forEach((list, k) => subs.push({ r: parseFloat(k), ord: subs.length, name: freshName(`倍率 x${k}`), list }));
    if (noRatio.length) subs.push({ r: 1, ord: subs.length, name: freshName(G.noRatio), list: noRatio });
    // [FIX-8] 显式二级排序键，不依赖引擎 sort 稳定性（ES6 时代 V8 对大数组不稳定）
    subs.sort((a, b) => (a.r - b.r) || (a.ord - b.ord));
    const ratioGroups = subs.map((s) => testGroup(s.name, s.list, rType));
    const ratioTop = ratioGroups.length ? { name: G.ratio, type: 'select', proxies: ratioGroups.map((g) => g.name) } : null;

    /* 3. 地区子组 */
    const cType = on('地区分组自动测速', false) ? 'url-test' : 'select';
    const cMap = new Map();
    if (regionSplit) for (const n of names) pushTo(cMap, regionOf(n), n);
    const regionGroups = [];
    if (regionSplit) {
      for (const r of REGIONS) { const l = cMap.get(r[0]); if (l && l.length) regionGroups.push(testGroup(freshName(r[0]), l, cType)); }
      const o = cMap.get(G.other); if (o && o.length) regionGroups.push(testGroup(freshName(G.other), o, cType));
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
    cand = cand.slice(); // 与 names 断开引用共享，避免多组共用同一数组

    /* 5. 策略组 */
    const groups = [];
    groups.push(withUse({
      name: G.main, type: 'select',
      proxies: [autoOn && hasAny && G.auto, fbOn && hasAny && G.fb, ratioTop && G.ratio, regionTop && G.region,
        ...(hasNodes ? names : ['DIRECT'])].filter(Boolean),
    }));
    if (autoOn && hasAny) {
      // [FIX-10] 只有 provider 时不要下发空的 proxies: []
      groups.push(withUse(Object.assign(
        { name: G.auto, type: 'url-test', url: T.url, interval: T.interval, timeout: T.timeout, tolerance: T.tolerance },
        cand.length ? { proxies: cand } : {}
      )));
    }
    groups.push({
      name: G.final, type: 'select',
      proxies: [G.main, ratioTop && G.ratio, regionTop && G.region, autoOn && hasAny && G.auto, fbOn && hasAny && G.fb, 'DIRECT', 'REJECT'].filter(Boolean),
    });
    if (adblock) groups.push({ name: G.ad, type: 'select', proxies: ['REJECT', 'DIRECT', G.main] });
    if (fbOn && hasAny) {
      groups.push(withUse(Object.assign(
        { name: G.fb, type: 'fallback', url: T.url, interval: T.interval, timeout: T.timeout },
        cand.length ? { proxies: cand.slice() } : {}
      )));
    }
    if (ratioGroups.length) groups.push(sepGroup(G.sepR), ratioTop, ...ratioGroups);
    if (regionGroups.length) groups.push(sepGroup(G.sepC), regionTop, ...regionGroups);

    /* 6. 规则 + rule-providers 一次性生成（顺序 = 优先级，一条链接一条规则，不合并） */
    const providers = {};
    const addProvider = (e, interval) => {
      const ext = EXT_BY_FORMAT[e.format] || 'list';
      providers[e.name] = {
        type: 'http', behavior: e.behavior, format: e.format, url: e.url,
        path: `./ruleset/${e.name}.${ext}`, interval,
      };
    };

    addProvider(DIRECT_SET, 3600);
    // [新增] 放在 DIRECT 之后、所有广告规则之前，保证优先于广告拦截规则命中，实现误判救回
    addProvider(PROXY_SET, 3600);
    const rules = [
      `RULE-SET,${DIRECT_SET.name},DIRECT`,
      `RULE-SET,${PROXY_SET.name},${G.main}`,
    ];
    for (const e of RULE_SETS) {
      if (e.target === 'proxy' && !ENABLE_PROXY_RULESETS) continue;
      if (e.target === 'reject' && !adblock) continue;
      if (DEDUPE_MIRROR_RULESETS && e.format === 'text' && MIRROR.has(setBaseKey(e.url))) continue;
      const target = e.target === 'proxy' ? G.main : (e.target === 'reject' ? G.ad : 'DIRECT');
      const suffix = (e.behavior === 'ipcidr' && NO_RESOLVE_IPCIDR) ? ',no-resolve' : '';
      rules.push(`RULE-SET,${e.name},${target}${suffix}`);
      addProvider(e, 86400);
    }
    rules.push(`MATCH,${G.final}`);

    /* 7. DNS（引用按实际生成的规则集名解析） */
    const known = new Set(Object.keys(providers));
    const d = buildDns(rawConfig.dns, known);
    sanitizeDns(d.dns, known);

    /* 8. 一次性落盘（中途抛错不会留下半改状态） */
    // [FIX-6] 内置 hosts 只做兜底，用户已有映射优先
    const userHosts = rawConfig.hosts && typeof rawConfig.hosts === 'object' && !Array.isArray(rawConfig.hosts) ? rawConfig.hosts : {};
    Object.assign(rawConfig, {
      proxies,
      'proxy-groups': groups,
      rules,
      'rule-providers': providers,
      dns: d.dns,
      hosts: Object.assign({}, d.hosts, userHosts),
      mode: 'rule', 'unified-delay': true, 'tcp-concurrent': true, ipv6: true,
    });
    console.log(`[info] 节点 ${proxies.length} 个｜策略组 ${groups.length} 个｜规则 ${rules.length} 条｜规则集 ${known.size} 个`);
    return rawConfig;
  } catch (err) {
    console.error('[error] 覆写异常，原配置保持不变:', err);
    return rawConfig;
  }
};

/* ---------------- 7) 导出 ---------------- */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    main, Compatible_With_Bettbox, ruleOptionsEnable,
    __test: {
      isJunkName, isJunkProxy, ratioOf, regionOf, cleanName, JUNK_CS, JUNK_CI,
      RULE_SETS, RULE_SET_DEFS, DIRECT_SET, PROXY_SET, PROXY_SET_URL, MIRROR,
      baseNameOf, fileNameOf, extOf, formatOf, findSetByFile,
    },
  };
}
