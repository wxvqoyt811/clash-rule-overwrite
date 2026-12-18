/* ============================================================================
 * 西瓜的脚本.js
 * 分流规则来源：订阅.yaml（42 个 rule-providers）+ 1 个手动直连规则集
 * 说明：本脚本只改规则与规则集，不新增策略组；直连只给 全球直连/国内媒体/哔哩哔哩
 * ========================================================================== */

/* ============================================================================
 * ① 节点测速参数（⚡ 自动选择 / 故障转移 / 倍率分组 / 地区分组 共用）
 * ========================================================================== */

// 测速请求地址：返回 HTTP 204 的空页面，只测“连通性 + 延迟”，几乎不耗流量
// 一般不用改；若该地址被墙/不可用，可换成 'http://cp.cloudflare.com/generate_204'
const TEST_URL = 'http://www.gstatic.com/generate_204';

// 单次测速超时（毫秒）：超过这个时间没响应就判定该节点不可用
// 数值越小切换越快，但网络抖动时容易误判；2000 = 2 秒较稳妥
const TEST_TIMEOUT = 2000;

// 自动测速周期（秒）：7200 = 每 2 小时重新对所有节点测速一次
// 数值越小越灵敏，但会更频繁请求测速地址
const TEST_INTERVAL = 7200;

// 切换容差（毫秒）：新节点的延迟要比当前节点低出这个值才切换
// 0 = 只要更快就切；设为 50 可避免延迟接近时反复横跳
const TEST_TOLERANCE = 0;

/* ============================================================================
 * ② 自动选择 / 故障转移 / 规则集开关
 * ========================================================================== */

// ⚡ 自动选择 与 故障转移 的“倍率过滤”设置
const AUTO_SELECT_RATIO_FILTER = {
  enable: true,   // true = 启用倍率过滤（只让倍率不超标的高倍节点不参与自动选择）
  maxRatio: 2,    // 倍率上限：节点名里解析出倍率 > 2 的节点，不进入 ⚡ 自动选择 的候选列表
                  // 例：节点名带「x3」会被排除；带「x2」保留；不带倍率的保留
};

// 故障转移（fallback）是否沿用倍率过滤后的节点列表
// true  = 故障转移只用 autoTestProxies（已按倍率过滤）
// false = 故障转移使用全部节点
const FALLBACK_USES_RATIO_FILTER = true;

// 是否启用“走代理”类规则集（里 target:'proxy' 的那些，例如 telegram_13 / openai_14）
// true  = 正常启用（默认）
// false = 所有走代理的规则集不生成，只剩直连/拦截规则，其余全部落到 MATCH 兜底
const ENABLE_PROXY_RULESETS = true;

// 给 Bettbox / 部分客户端提供的兼容字段，用于声明“本脚本支持这些策略组开关”，一般不动
const Compatible_With_Bettbox = { ruleOptionsEnable: true };

/* ============================================================================
 * ③ 核心策略组名称（必须与下面 ruleOptionsEnable 里引用的名字一致）
 * ========================================================================== */

// 主代理组：所有“走代理”的规则最终都指向它（= 你在客户端里选的出口）
const MAIN_GROUP_NAME = '🚀 节点选择';

// 广告拦截组：广告/净化类规则集指向它，默认选 REJECT
const ADBLOCK_GROUP_NAME = '🚫 广告拦截';

// 兜底组：规则全部没命中时走它（第一项是 🚀 节点选择，等于默认代理）
const FINAL_GROUP_NAME = '🐟 漏网之鱼';

/* ============================================================================
 * ④ 节点分组名称（用于倍率分组 / 地区分组 / 自动测速组）
 * ========================================================================== */

// 倍率分组的总开关组（select，里面列出各个「倍率 xN」子组）
const RATIO_GROUP_NAME = '📊 节点倍率';

// 节点名里没有倍率信息时，归到这个子组
const NO_RATIO_GROUP_NAME = '无标识 x1';

// 自动测速组（url-test）：从候选节点里自动挑延迟最低的
const AUTO_GROUP_NAME = '⚡ 自动选择';

// 故障转移组（fallback）：按顺序用第一个可用节点，挂了自动往后换
const FALLBACK_GROUP_NAME = '故障转移';

/* ============================================================================
 * ⑤ 分隔符 / 地区分组名称
 * ========================================================================== */

// 在客户端策略组列表里显示的“——倍率——”分隔项（点它等于切回 🚀 节点选择）
const SEPARATOR_GROUP_NAME = '——倍率——';

// 同上，地区分组用的分隔项
const SEPARATOR_GROUP_NAME_2 = '——国家——';

// 地区分组的总开关组（select，里面列出各个国家/地区子组）
const REGION_OVERVIEW_GROUP_NAME = '🌍 地区选择';

// 节点名识别不出国家时，归到这个子组
const REGION_OTHER_GROUP_NAME = '🌐 其他';

/* ============================================================================
 * ⑥ 功能开关总表（每一项都控制一个功能是否开启）
 * ========================================================================== */

const ruleOptionsEnable = {
  // ⚡ 自动选择 组：true = 创建；false = 不创建（主组里也不显示它）
  [AUTO_GROUP_NAME]: true,

  // 故障转移 组：true = 创建；false = 不创建。默认关闭，避免组太多
  [FALLBACK_GROUP_NAME]: false,

  // 广告拦截：true = 生成 banad_4 / banprogramad_5 / adobe_40 / idm_41 并指向 🚫 广告拦截
  //           false = 这些规则集不生成，广告域名会继续往下匹配（= 不拦截）
  广告拦截: true,

  // 信息节点过滤：true = 过滤掉节点名以「剩余流量 / 距离下次重置剩余 / 套餐到期」开头的假节点
  //               false = 保留它们（它们不是真节点，建议保持 false 即不过滤）
  过滤信息节点: false,

  // 倍率分组：true = 把节点按倍率（x1 / x2 / x3…）自动拆成子组
  节点倍率动态分组: true,

  // 倍率分组测速：true = 每个「倍率 xN」子组用 url-test 自动测速；false = 改成 select 手动选
  倍率分组自动测速: true,

  // 地区分组：true = 把节点按国家/地区拆成子组；默认关闭
  地区动态分组: false,

  // 地区分组测速：true = 地区子组用 url-test；false = select 手动选
  地区分组自动测速: false,
};

/* ============================================================================
 * ⑦ 倍率上限容错值
 * ========================================================================== */

// 把 AUTO_SELECT_RATIO_FILTER.maxRatio 取出来并做合法性校验：
// 只有它是 > 0 的正常数字才用，否则兜底用 2。避免配置写错导致过滤逻辑失效
const AUTO_SELECT_MAX_RATIO =
  Number.isFinite(AUTO_SELECT_RATIO_FILTER.maxRatio) &&
  AUTO_SELECT_RATIO_FILTER.maxRatio > 0
    ? AUTO_SELECT_RATIO_FILTER.maxRatio
    : 2;

/* ============================================================================
 * ⑧ 节点名识别规则
 * ========================================================================== */

// 识别“信息节点”的正则：命中则视为假的统计节点（可选过滤）
const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

// 保留名列表：这些名字是内核内置的特殊策略，节点不能用同名，否则会冲突
const RESERVED_PROXY_NAMES = new Set([
  'DIRECT',      // 直连
  'REJECT',      // 拒绝连接
  'REJECT-DROP', // 静默丢弃
  'COMPATIBLE',  // 兼容模式
  'PASS',        // 透传
  'PASS-RULE',   // 按规则透传
  'GLOBAL',      // 全局
]);

/* ============================================================================
 * ⑨ 手动直连域名规则集（最高优先级，每 1 小时更新）
 * ========================================================================== */

const MANUAL_DIRECT_RULE_SET = {
  // 规则集在配置里的名字，规则里用 RULE-SET,manual_direct,DIRECT 引用
  name: 'manual_direct',

  // 远端地址：纯文本域名列表，一行一个域名，+. 前缀等价于 DOMAIN-SUFFIX
  url: 'https://raw.githubusercontent.com/wxvqoyt811/clash-rule-overwrite/refs/heads/main/direct-domains.txt',

  // 本地缓存路径：内核会把下载结果存这里；想强制刷新时删掉该文件重启即可
  path: './ruleset/manual_direct.txt',

  // 更新间隔（秒）：3600 = 1 小时拉取一次最新列表
  interval: 3600,
};

/* ============================================================================
 * ⑩ 工具函数
 * ========================================================================== */

/* 从节点名里解析倍率：支持「x2 / 2x / ×2 / 2倍」并兼容全角数字 */
function extractRatio(name) {
  if (typeof name !== 'string') return null;

  // 全角数字 / 全角句点 转半角，避免「２ｘ」「２．５倍」识别不出来
  const n = name
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');

  // 形式一：x2 / ×2 / 2x 这种，前后不能紧跟字母数字（避免误伤 100Mbps）
  let m = n.match(/(?:^|[^A-Za-z0-9])(?:[xX×*Ｘｘ])\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9])/);
  if (m) return m[1];

  m = n.match(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(?:[xX×*Ｘｘ])(?![A-Za-z0-9])/);
  if (m) return m[1];

  // 形式二：中文「2倍」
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
  // 关键词 / 旗帜 / 国家码 三选一命中即算该地区；国家码要求前后不是字母
  pattern: new RegExp(
    [words.join('|'), flags.join('|'), `(?:^|[^A-Za-z])(?:${codes.join('|')})(?=\\d|[^A-Za-z]|$)`].join('|'),
    'i'
  ),
}));

/* 按节点名判断所属地区 */
function detectRegion(name) {
  for (const r of REGION_RULES) if (r.pattern.test(name)) return r.name;
  return REGION_OTHER_GROUP_NAME;
}

/* 生成分隔组：点它等于切回 🚀 节点选择 */
function createSeparatorGroup(name) {
  return { name, type: 'select', proxies: [MAIN_GROUP_NAME] };
}

/* 节点去重 + 过滤非法节点（保留名 / 非字符串名） */
function dedupeProxies(list) {
  const seen = new Set(RESERVED_PROXY_NAMES);
  const out = [];
  for (const p of list) {
    if (!p || typeof p.name !== 'string') continue;
    if (seen.has(p.name)) {
      console.warn(`[代理脚本] 跳过重复或保留名节点: ${p.name}`);
      continue;
    }
    seen.add(p.name);
    out.push(p);
  }
  return out;
}

/* 生成测速组：type=url-test 时自动带上测速参数，select 时不带 */
function mkTestGroup(name, list, type) {
  return {
    name,
    type,
    proxies: list,
    ...(type === 'url-test'
      ? { url: TEST_URL, interval: TEST_INTERVAL, timeout: TEST_TIMEOUT, tolerance: TEST_TOLERANCE }
      : {}),
  };
}

/* ============================================================================
 * ⑪ 主流程
 * ========================================================================== */

function main(config) {
  if (!config || typeof config !== 'object') return config;
  const mainGroup = MAIN_GROUP_NAME;

  /* ---- 1. 节点清洗 ---- */
  const rawProxies = Array.isArray(config.proxies) ? config.proxies : [];
  const providerNames = Object.keys(
    config['proxy-providers'] && typeof config['proxy-providers'] === 'object'
      ? config['proxy-providers']
      : {}
  );
  // 只有 proxy-providers、没有 proxies 列表时，本脚本无法安全重写分组，直接放过
  if (rawProxies.length === 0 && providerNames.length > 0) {
    console.warn('[代理脚本] 订阅仅包含 proxy-providers（无 proxies 列表），本脚本无法安全改写分组，已跳过改写');
    return config;
  }

  const validProxies = rawProxies.filter((p) => p && typeof p.name === 'string');
  // 按「过滤信息节点」开关决定是否剔除统计类假节点
  const infoFiltered =
    ruleOptionsEnable.过滤信息节点 !== false
      ? validProxies.filter((p) => !INFO_PROXY_REGEX.test(p.name))
      : validProxies;
  const deduped = dedupeProxies(infoFiltered);

  // 与策略组同名的节点会被剔除，避免内核报重复名
  const reserved = new Set([
    MAIN_GROUP_NAME, ADBLOCK_GROUP_NAME, FINAL_GROUP_NAME,
    RATIO_GROUP_NAME, NO_RATIO_GROUP_NAME, AUTO_GROUP_NAME, FALLBACK_GROUP_NAME,
    SEPARATOR_GROUP_NAME, SEPARATOR_GROUP_NAME_2,
    REGION_OVERVIEW_GROUP_NAME, REGION_OTHER_GROUP_NAME,
  ]);
  const proxies = deduped.filter((p) => {
    if (reserved.has(p.name)) {
      console.warn(`[代理脚本] 节点名与策略组名冲突，已跳过: ${p.name}`);
      return false;
    }
    return true;
  });
  config.proxies = proxies;

  const proxyNames = proxies.map((p) => p.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  /* ---- 2. 倍率分组 ---- */
  const enableRatioGrouping = ruleOptionsEnable.节点倍率动态分组 !== false && proxyNames.length > 0;
  const enableRatioAutoTest = ruleOptionsEnable.倍率分组自动测速 !== false;
  const ratioMap = new Map();   // 倍率 -> 节点名列表
  const noRatioNames = [];      // 没写倍率的节点

  if (enableRatioGrouping) {
    proxies.forEach((p) => {
      const r = extractRatio(p.name);
      if (r !== null) {
        const k = String(parseFloat(r)); // 标准化：2.0 → 2
        if (!ratioMap.has(k)) ratioMap.set(k, []);
        ratioMap.get(k).push(p.name);
      } else {
        noRatioNames.push(p.name);
      }
    });
  }

  const ratioEntries = [];
  if (enableRatioGrouping && ratioMap.size > 0) {
    Array.from(ratioMap.keys())
      .sort((a, b) => parseFloat(a) - parseFloat(b))
      .forEach((k) => {
        ratioEntries.push({
          ratio: parseFloat(k),
          group: mkTestGroup(`倍率 x${k}`, ratioMap.get(k), enableRatioAutoTest ? 'url-test' : 'select'),
        });
      });
  }
  if (enableRatioGrouping && noRatioNames.length > 0) {
    ratioEntries.push({
      ratio: 1.0, // 无倍率节点按 1 倍处理，排序时排在 1 倍位置
      group: mkTestGroup(NO_RATIO_GROUP_NAME, noRatioNames, enableRatioAutoTest ? 'url-test' : 'select'),
    });
  }
  ratioEntries.sort((a, b) => a.ratio - b.ratio);
  const ratioSubGroups = ratioEntries.map((e) => e.group);
  const ratioOverviewGroup =
    ratioSubGroups.length > 0
      ? { name: RATIO_GROUP_NAME, type: 'select', proxies: ratioSubGroups.map((g) => g.name) }
      : null;

  /* ---- 3. 地区分组 ---- */
  const enableRegionGrouping = ruleOptionsEnable.地区动态分组 === true && proxyNames.length > 0;
  const enableRegionAutoTest = ruleOptionsEnable.地区分组自动测速 === true;
  const regionSubGroups = [];
  let regionOverviewGroup = null;

  if (enableRegionGrouping) {
    const regionMap = new Map();
    proxies.forEach((p) => {
      const r = detectRegion(p.name);
      if (!regionMap.has(r)) regionMap.set(r, []);
      regionMap.get(r).push(p.name);
    });
    // 按 REGION_RULES 的顺序输出，最后补上「🌐 其他」
    REGION_RULES.map((r) => r.name)
      .concat(REGION_OTHER_GROUP_NAME)
      .forEach((rn) => {
        const names = regionMap.get(rn);
        if (!names || names.length === 0) return;
        regionSubGroups.push(mkTestGroup(rn, names, enableRegionAutoTest ? 'url-test' : 'select'));
      });
    if (regionSubGroups.length > 0) {
      regionOverviewGroup = {
        name: REGION_OVERVIEW_GROUP_NAME,
        type: 'select',
        proxies: regionSubGroups.map((g) => g.name),
      };
    }
  }

  /* ---- 4. 自动选择 / 故障转移 ---- */
  const enableAuto = ruleOptionsEnable[AUTO_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableFallback = ruleOptionsEnable[FALLBACK_GROUP_NAME] !== false && proxyNames.length > 0;
  const enableAdblock = ruleOptionsEnable.广告拦截 !== false;

  // 计算 ⚡ 自动选择 的候选节点（按倍率上限过滤）
  let autoTestProxies = proxyNames;
  if (AUTO_SELECT_RATIO_FILTER.enable !== false) {
    autoTestProxies = proxyNames.filter((name) => {
      const r = extractRatio(name);
      return r === null || parseFloat(r) <= AUTO_SELECT_MAX_RATIO;
    });
    // 全被过滤掉时兜底用全量节点，避免组为空导致配置报错
    if (autoTestProxies.length === 0) {
      console.warn(`[代理脚本] 所有节点倍率均高于 ${AUTO_SELECT_MAX_RATIO}，⚡ 自动选择已回退为全量节点`);
      autoTestProxies = proxyNames;
    }
  }
  const fallbackProxies =
    FALLBACK_USES_RATIO_FILTER && autoTestProxies.length > 0 ? autoTestProxies : proxyNames;

  /* ---- 5. 组装策略组 ---- */
  const groups = [];

  // 🚀 节点选择：自动选择 / 故障转移 / 倍率总组 / 地区总组 / 所有节点
  const selectProxies = [];
  if (enableAuto) selectProxies.push(AUTO_GROUP_NAME);
  if (enableFallback) selectProxies.push(FALLBACK_GROUP_NAME);
  if (ratioOverviewGroup) selectProxies.push(RATIO_GROUP_NAME);
  if (regionOverviewGroup) selectProxies.push(REGION_OVERVIEW_GROUP_NAME);
  selectProxies.push(...usableNames);
  groups.push({ name: mainGroup, type: 'select', proxies: selectProxies });

  // ⚡ 自动选择：url-test，自动挑延迟最低的节点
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

  // 🐟 漏网之鱼：兜底组，第一项是 🚀 节点选择（= 默认走代理），末尾可手动选 DIRECT/REJECT
  const finalProxies = [mainGroup];
  if (ratioOverviewGroup) finalProxies.push(RATIO_GROUP_NAME);
  if (regionOverviewGroup) finalProxies.push(REGION_OVERVIEW_GROUP_NAME);
  if (enableAuto) finalProxies.push(AUTO_GROUP_NAME);
  if (enableFallback) finalProxies.push(FALLBACK_GROUP_NAME);
  finalProxies.push('DIRECT', 'REJECT');
  groups.push({ name: FINAL_GROUP_NAME, type: 'select', proxies: finalProxies });

  // 🚫 广告拦截：默认 REJECT，可切 DIRECT（放行）或 🚀 节点选择（走代理）
  if (enableAdblock) {
    groups.push({ name: ADBLOCK_GROUP_NAME, type: 'select', proxies: ['REJECT', 'DIRECT', mainGroup] });
  }

  // 故障转移：按列表顺序用第一个可用节点，挂了自动换下一个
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

  // 倍率分组：分隔项 + 总组 + 各倍率子组
  if (ratioSubGroups.length > 0) {
    groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME));
    if (ratioOverviewGroup) groups.push(ratioOverviewGroup);
    groups.push(...ratioSubGroups);
  }

  // 地区分组：分隔项 + 总组 + 各国家/地区子组
  if (regionSubGroups.length > 0) {
    groups.push(createSeparatorGroup(SEPARATOR_GROUP_NAME_2));
    if (regionOverviewGroup) groups.push(regionOverviewGroup);
    groups.push(...regionSubGroups);
  }

  config['proxy-groups'] = groups;

  // 告诉兼容层：哪些策略组开关确实生成了组
  const createdGroupNames = new Set(groups.map((g) => g.name));
  Compatible_With_Bettbox.policyGroupOptions = Object.keys(ruleOptionsEnable).filter((k) =>
    createdGroupNames.has(k)
  );

  /* ---- 6. 规则 ---- */
  config.rules = buildProxyRules(mainGroup, enableAdblock);

  /* ---- 7. 基础配置 ---- */
  config.mode = 'rule';           // 规则分流模式
  config['unified-delay'] = true; // 统一延迟计算（不同协议延迟口径一致）
  config['tcp-concurrent'] = true;// TCP 并发连接（多 IP 域名并行建连，取最快）
  config.ipv6 = true;             // 启用 IPv6
  config.hosts = {
    ...(config.hosts && typeof config.hosts === 'object' ? config.hosts : {}),
    'doh.pub': ['1.12.12.12', '120.53.53.53'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],
  };

  /* ---- 8. DNS 覆写 ---- */
  const prevDns = config.dns && typeof config.dns === 'object' ? config.dns : {};
  const prevFakeIpFilter = Array.isArray(prevDns['fake-ip-filter']) ? prevDns['fake-ip-filter'] : [];

  config.dns = {
    ...prevDns,
    enable: true,
    ipv6: true,
    'use-hosts': true,
    'use-system-hosts': true,
    'cache-algorithm': 'arc',            // ARC 缓存算法，命中率更高
    'enhanced-mode': 'fake-ip',          // fake-ip 模式：域名先回 198.18.x.x，规避 DNS 污染
    'fake-ip-range': '198.18.0.1/15',    // fake-ip IPv4 段
    'fake-ip-range6': '2001:2::1/48',    // fake-ip IPv6 段
    'respect-rules': true,               // DNS 请求也走规则分流
    // fake-ip 白名单：这些域名不做 fake-ip，直接真实解析
    'fake-ip-filter': Array.from(
      new Set([
        ...prevFakeIpFilter,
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
      ])
    ),
    // 用于解析 DNS 服务器自身域名的 DNS（必须能直连）
    'default-nameserver': ['114.114.114.114#DIRECT', 'tls://223.5.5.5#DIRECT'],
    // 用于解析代理节点域名的 DNS
    'proxy-server-nameserver': [
      '114.114.114.114#DIRECT',
      'tls://223.5.5.5#DIRECT',
      'https://doh.pub/dns-query#DIRECT',
    ],
    // 默认 DNS：走代理的 DoH（解析境外域名）
    nameserver: ['https://dns.google/dns-query', 'https://1.1.1.1/dns-query'],
    // 按规则集指定 DNS：局域/国内域名用国内 DNS，避免解析绕路
    'nameserver-policy': {
      'rule-set:localareanetwork_2': 'system',
      'rule-set:direct_36': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:chinamedia_31': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
      'rule-set:bilibili_30': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    },
    // 走 DIRECT 的域名用国内 DNS
    'direct-nameserver': ['223.5.5.5#DIRECT', '119.29.29.29#DIRECT'],
    'direct-nameserver-follow-policy': true,
  };

  sanitizeDnsRuleSetRefs(config.dns);

  // 只保留规则/DNS 真正引用到的 rule-provider，避免无谓下载
  config['rule-providers'] = buildRuleProviders(
    enableAdblock,
    collectReferencedRuleSetNames(config.rules, config.dns)
  );

  return config;
}

/* ============================================================================
 * ⑫ 规则集清单（来自 订阅.yaml）
 * ----------------------------------------------------------------------------
 * name   : 规则集名称（配置里 RULE-SET,<name>,<出口> 用它引用）
 * url    : 规则集远端地址
 * target : 'direct' → DIRECT（仅 全球直连 / 国内媒体 / 哔哩哔哩 三组）
 *          'proxy'  → 🚀 节点选择（其余全部走代理）
 *          'reject' → 🚫 广告拦截（受 ruleOptionsEnable.广告拦截 开关控制）
 * format : 'text' 表示裸文本 .list；缺省表示 yaml
 * behavior: 'ipcidr' 表示纯 IP 段规则集；缺省为 classical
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

// 已定义的规则集名集合（用于校验 DNS 里的 rule-set:xxx 是否合法）
const DEFINED_RULE_SET_NAMES = new Set(RULE_SET_LIST.map((e) => e.name));

// rule-set 引用前缀
const RULE_SET_PREFIX = 'rule-set:';

/* ============================================================================
 * ⑬ 规则集引用收集 / DNS 清洗
 * ========================================================================== */

/* 从一段文本里提取 rule-set 名（支持 RULE-SET,xxx,组 和 rule-set:xxx 两种写法） */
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
  if (typeof value === 'string') {
    addRuleSetRefsFromText(value, nameSet);
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return;
    seen.add(value);
    value.forEach((i) => collectRuleSetNamesDeep(i, nameSet, seen));
    return;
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
  const unknownRefs = new Set();

  const checkRef = (v) => {
    if (typeof v !== 'string') return;
    if (!v.toLowerCase().startsWith(RULE_SET_PREFIX)) return;
    const n = v.slice(RULE_SET_PREFIX.length);
    if (!DEFINED_RULE_SET_NAMES.has(n)) {
      unknownRefs.add(v);
      console.warn(`[代理脚本] DNS 引用了未定义的规则集，已移除: ${v}`);
    }
  };

  if (Array.isArray(dnsConfig['fake-ip-filter'])) {
    dnsConfig['fake-ip-filter'] = dnsConfig['fake-ip-filter'].filter((i) => {
      checkRef(i);
      return !unknownRefs.has(i);
    });
  }

  if (dnsConfig['nameserver-policy'] && typeof dnsConfig['nameserver-policy'] === 'object') {
    const policy = {};
    Object.keys(dnsConfig['nameserver-policy']).forEach((k) => {
      checkRef(k);
      if (!unknownRefs.has(k)) policy[k] = dnsConfig['nameserver-policy'][k];
    });
    dnsConfig['nameserver-policy'] = policy;
  }
}

/* ============================================================================
 * ⑭ 构建 rule-providers 与规则
 * ========================================================================== */

function buildRuleProviders(enableAdblock, referencedNames) {
  // manual_direct 始终加入（手动直连域名，behavior=domain、format=text）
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
  RULE_SET_LIST.forEach((entry) => {
    // 广告拦截关闭时不生成广告规则集
    if (entry.target === 'reject' && !enableAdblock) return;
    // 代理规则集开关关闭时不生成代理规则集
    if (entry.target === 'proxy' && !ENABLE_PROXY_RULESETS) { skipped += 1; return; }
    // 没被任何规则/ DNS 引用的规则集不生成，省流量
    if (referencedNames && referencedNames.size > 0 && !referencedNames.has(entry.name)) {
      skipped += 1;
      return;
    }

    const fmt = entry.format || 'yaml';
    const ext = fmt === 'text' ? 'list' : fmt === 'mrs' ? 'mrs' : 'yaml';

    providers[entry.name] = {
      type: 'http',
      behavior: entry.behavior || 'classical',
      format: fmt,
      url: entry.url,
      path: `./ruleset/${entry.name}.${ext}`,
      interval: 86400, // 规则集统一 24 小时更新一次
    };
  });

  if (skipped > 0) console.log(`[代理脚本] 跳过 ${skipped} 个未被 rules/dns 引用的规则集`);
  return providers;
}

/* 规则出口映射：根据 target 决定落到哪个策略组 */
function ruleTargetOf(entry, mainGroup) {
  if (entry.target === 'proxy') return mainGroup;   // 走代理
  if (entry.target === 'reject') return ADBLOCK_GROUP_NAME; // 广告拦截
  return 'DIRECT';                                   // 直连
}

/* 规则列表：manual_direct 直连 → 规则集（顺序与 yaml 一致）→ MATCH 兜底 */
function buildProxyRules(mainGroup, enableAdblock) {
  const rules = [`RULE-SET,${MANUAL_DIRECT_RULE_SET.name},DIRECT`];

  RULE_SET_LIST.forEach((entry) => {
    if (entry.target === 'proxy' && !ENABLE_PROXY_RULESETS) return;
    if (entry.target === 'reject' && !enableAdblock) return;
    rules.push(`RULE-SET,${entry.name},${ruleTargetOf(entry, mainGroup)}`);
  });

  rules.push(`MATCH,${FINAL_GROUP_NAME}`);
  return rules;
}

/* ============================================================================
 * ⑮ 导出
 * ========================================================================== */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { main, Compatible_With_Bettbox, ruleOptionsEnable };
}
