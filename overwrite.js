/**
 * 代理分流覆写脚本（动态主组名版 + 广告拦截 + 漏网之鱼 + 节点倍率分组）
 * 说明：
 * 1. 不包含任何真实节点信息，节点来自订阅；
 * 2. 组顺序：主策略组 -> 自动选择 -> 节点倍率(总览组) -> 漏网之鱼 -> 广告拦截；
 *    故障转移若开启，放在其后；倍率子组放在最末尾；
 * 3. 主策略组名称根据原配置动态获取，并自动替换原标记；
 * 4. DNS 使用海外 Cloudflare；
 * 5. 分流规则完整保留，目标组名动态替换；
 * 6. 可通过 过滤信息节点 开关决定是否移除订阅信息节点；
 * 7. 可通过 广告拦截 开关决定是否启用广告拦截；
 * 8. 新增：按节点名称中的倍率（x0.1 / X1.0 / ×0.1 / 1.0× 等）自动生成倍率分类组；
 * 9. 新增：自动选择倍率过滤开关，开启后超过 AUTO_SELECT_MAX_RATIO 的节点不进自动选择；
 * 10. AUTO_SELECT_MAX_RATIO 默认 2，可在代码顶部改为 4 / 5 / 6 等；
 * 11. 节点倍率总览组放在自动选择下面、漏网之鱼上面；倍率子组放在最末尾；
 * 12. 新增：支持中文「倍」倍率写法（如 -0.1 倍 / － 0.2 倍 / -0.3倍）。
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

// 广告规则集名称
const ADBLOCK_PROVIDER_NAME = 'adblock_mrs';

// 新增：倍率总览组名称
const RATIO_GROUP_NAME = '节点倍率';

// 新增：自动选择的倍率上限（默认 2，可改为 4 / 5 / 6 等）
const AUTO_SELECT_MAX_RATIO = 2;

// 固定开关；主策略组开关在 main 中动态加入
const ruleOptionsEnable = {
  自动选择: true,
  故障转移: false,
  过滤信息节点: false, // true=移除订阅信息节点；false=保留
  广告拦截: true, // true=启用广告拦截组；false=不生成广告拦截组与规则
  节点倍率: true, // true=启用倍率分组；false=不生成倍率分类组
  自动选择倍率过滤: true, // true=超过 AUTO_SELECT_MAX_RATIO 的节点不进自动选择；false=全部节点可选
};

const INFO_PROXY_REGEX = /^\s*(剩余流量|距离下次重置剩余|套餐到期)/;

/**
 * 从节点名称中提取倍率。
 * 支持格式：
 *   x0.1 / X1.0 / ×0.1 / *0.1 / Ｘ0.1 / ｘ0.1
 *   0.1x / 1.0X / 0.1× / 1.0* / 0.1Ｘ / 1.0ｘ
 *   中文「倍」：0.1倍 / 0.2 倍 / -0.3 倍 / － 0.2 倍（忽略数字前的负号或分隔符）
 * 匹配失败返回 null。
 */
function extractRatio(name) {
  if (typeof name !== 'string') return null;

  // 将全角数字（０-９）、全角小数点（．）统一为半角，提升兼容性
  const normalized = name
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');

  // 前置倍率：x/X/×/*/Ｘ/ｘ 后跟数字，允许中间空格
  let m = normalized.match(/(?:[xX×*Ｘｘ])\s*(\d+(?:\.\d+)?)/);
  if (m) return m[1];

  // 后置倍率（符号）：数字后跟 x/X/×/*/Ｘ/ｘ
  m = normalized.match(/(\d+(?:\.\d+)?)\s*[xX×*Ｘｘ]/);
  if (m) return m[1];

  // 后置倍率（中文「倍」）：数字后跟「倍」，忽略数字前的负号/分隔符
  // 例如 -0.1 倍 / － 0.2 倍 / -0.3倍
  m = normalized.match(/(\d+(?:\.\d+)?)\s*倍/);
  if (m) return m[1];

  return null;
}

/**
 * 动态获取主策略组名称
 * 优先取原配置中第一个 select 组名；
 * 若名称含原始标记，则替换为通用名；
 * 取不到则回退为通用名。
 */
function getMainGroupName(config) {
  const normalizeName = (name) => {
    if (typeof name !== 'string') return '';
    let trimmed = name.trim();
    if (!trimmed) return '';
    if (trimmed.includes(ORIGIN_GROUP_KEYWORD)) {
      trimmed = trimmed.replace(
        new RegExp(ORIGIN_GROUP_KEYWORD, 'g'),
        FALLBACK_GROUP_NAME
      ).trim();
    }
    return trimmed || FALLBACK_GROUP_NAME;
  };

  const groups = config['proxy-groups'];
  if (Array.isArray(groups)) {
    const selectGroup = groups.find(
      (g) => g && g.type === 'select' && typeof g.name === 'string' && g.name.trim()
    );
    if (selectGroup) {
      return normalizeName(selectGroup.name);
    }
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

  // 基础有效性过滤：非对象或 name 非字符串的一律剔除，避免后续报错
  const validProxies = rawProxies.filter(
    (proxy) => proxy && typeof proxy.name === 'string'
  );

  // 根据开关决定是否移除“剩余流量 / 距离下次重置 / 套餐到期”等信息节点
  const enableFilterInfo = ruleOptionsEnable.过滤信息节点 !== false;
  const proxies = enableFilterInfo
    ? validProxies.filter((proxy) => !INFO_PROXY_REGEX.test(proxy.name))
    : validProxies;

  config.proxies = proxies;

  const proxyNames = proxies.map((proxy) => proxy.name);
  const usableNames = proxyNames.length > 0 ? proxyNames : ['DIRECT'];

  // ========== 按倍率解析节点 ==========
  const enableRatio = ruleOptionsEnable.节点倍率 !== false && proxyNames.length > 0;
  const ratioMap = new Map(); // 倍率字符串（如 "0.1"、"1.0"） -> 节点名数组
  if (enableRatio) {
    proxies.forEach((proxy) => {
      const ratio = extractRatio(proxy.name);
      if (ratio !== null) {
        if (!ratioMap.has(ratio)) ratioMap.set(ratio, []);
        ratioMap.get(ratio).push(proxy.name);
      }
    });
  }

  const ratioGroups = []; // 倍率子组 + 总览组
  const ratioGroupNames = []; // 用于主策略组选项
  if (ratioMap.size > 0) {
    // 按倍率数值从小到大排序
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

    // 总览组：聚合各倍率子组，方便主策略组一键切换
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
  // 开关开启时：倍率 <= AUTO_SELECT_MAX_RATIO 或 无倍率标识 的节点进入自动选择；
  // 开关关闭时：所有节点进入自动选择。
  const enableAutoRatioFilter = ruleOptionsEnable.自动选择倍率过滤 !== false;
  let autoTestProxies = proxyNames;
  if (enableAutoRatioFilter) {
    autoTestProxies = proxyNames.filter((name) => {
      const ratio = extractRatio(name);
      if (ratio === null) return true; // 无倍率标识，保留
      return parseFloat(ratio) <= AUTO_SELECT_MAX_RATIO;
    });
    // 保底：过滤后为空则回退到全部节点，避免配置校验失败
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

  // 分离出「节点倍率」总览组与各倍率子组
  const ratioOverviewGroup = ratioGroups.find((g) => g.name === RATIO_GROUP_NAME) || null;
  const ratioSubGroups = ratioGroups.filter((g) => g.name !== RATIO_GROUP_NAME);

  // 3) 节点倍率总览组（只放总览组，不含子组）—— 放在自动选择下面、漏网之鱼上面
  if (ratioOverviewGroup) {
    groups.push(ratioOverviewGroup);
  }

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

  // 6) 故障转移（若开启，放在最后，避免占用用户指定的前 5 个位置）
  if (enableFallback) {
    groups.push({
      name: '故障转移',
      type: 'fallback',
      proxies: proxyNames,
      url: 'http://www.gstatic.com/generate_204',
      interval: 7200,
    });
  }

  // 7) 倍率子组（倍率 x0.x 等）放到整组列表最末尾
  if (ratioSubGroups.length > 0) {
    groups.push(...ratioSubGroups);
  }

  config['proxy-groups'] = groups;

  // 广告拦截规则集
  if (enableAdblock) {
    if (!config['rule-providers'] || typeof config['rule-providers'] !== 'object') {
      config['rule-providers'] = {};
    }
    config['rule-providers'][ADBLOCK_PROVIDER_NAME] = {
      type: 'http',
      format: 'mrs',
      behavior: 'classical',
      url: 'https://cdn.jsdelivr.net/gh/REIJI007/AdBlock_Rule_For_Clash@main/adblock_reject.mrs',
      path: './ruleset/adblock_reject.mrs',
      interval: 1200,
    };
  }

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
    nameserver: [
      'https://cloudflare-dns.com/dns-query',
      'https://1.1.1.1/dns-query',
    ],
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

// ==================== 规则模板与生成函数（放在最后） ====================

const PROXY_RULES_TEMPLATE = `
RULE-SET,adblock_mrs,广告拦截
IP-CIDR,1.1.1.1/32,__MAIN_GROUP__,no-resolve
IP-CIDR,8.8.8.8/32,__MAIN_GROUP__,no-resolve
DOMAIN-SUFFIX,services.googleapis.cn,__MAIN_GROUP__
DOMAIN-SUFFIX,xn--ngstr-lra8j.com,__MAIN_GROUP__
DOMAIN,safebrowsing.urlsec.qq.com,DIRECT
DOMAIN,safebrowsing.googleapis.com,DIRECT
DOMAIN,developer.apple.com,__MAIN_GROUP__
DOMAIN-SUFFIX,digicert.com,__MAIN_GROUP__
DOMAIN,ocsp.apple.com,__MAIN_GROUP__
DOMAIN,ocsp.comodoca.com,__MAIN_GROUP__
DOMAIN,ocsp.usertrust.com,__MAIN_GROUP__
DOMAIN,ocsp.sectigo.com,__MAIN_GROUP__
DOMAIN,ocsp.verisign.net,__MAIN_GROUP__
DOMAIN-SUFFIX,apple-dns.net,__MAIN_GROUP__
DOMAIN,testflight.apple.com,__MAIN_GROUP__
DOMAIN,sandbox.itunes.apple.com,__MAIN_GROUP__
DOMAIN,itunes.apple.com,__MAIN_GROUP__
DOMAIN-SUFFIX,apps.apple.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blobstore.apple.com,__MAIN_GROUP__
DOMAIN,cvws.icloud-content.com,__MAIN_GROUP__
DOMAIN-SUFFIX,mzstatic.com,DIRECT
DOMAIN-SUFFIX,itunes.apple.com,DIRECT
DOMAIN-SUFFIX,icloud.com,DIRECT
DOMAIN-SUFFIX,icloud-content.com,DIRECT
DOMAIN-SUFFIX,me.com,DIRECT
DOMAIN-SUFFIX,aaplimg.com,DIRECT
DOMAIN-SUFFIX,cdn20.com,DIRECT
DOMAIN-SUFFIX,cdn-apple.com,DIRECT
DOMAIN-SUFFIX,akadns.net,DIRECT
DOMAIN-SUFFIX,akamaiedge.net,DIRECT
DOMAIN-SUFFIX,edgekey.net,DIRECT
DOMAIN-SUFFIX,mwcloudcdn.com,DIRECT
DOMAIN-SUFFIX,mwcname.com,DIRECT
DOMAIN-SUFFIX,apple.com,DIRECT
DOMAIN-SUFFIX,apple-cloudkit.com,DIRECT
DOMAIN-SUFFIX,apple-mapkit.com,DIRECT
DOMAIN,cn.bing.com,DIRECT
DOMAIN-SUFFIX,126.com,DIRECT
DOMAIN-SUFFIX,126.net,DIRECT
DOMAIN-SUFFIX,127.net,DIRECT
DOMAIN-SUFFIX,163.com,DIRECT
DOMAIN-SUFFIX,360buyimg.com,DIRECT
DOMAIN-SUFFIX,36kr.com,DIRECT
DOMAIN-SUFFIX,acfun.tv,DIRECT
DOMAIN-SUFFIX,air-matters.com,DIRECT
DOMAIN-SUFFIX,aixifan.com,DIRECT
DOMAIN-KEYWORD,alicdn,DIRECT
DOMAIN-KEYWORD,alipay,DIRECT
DOMAIN-KEYWORD,taobao,DIRECT
DOMAIN-SUFFIX,amap.com,DIRECT
DOMAIN-SUFFIX,autonavi.com,DIRECT
DOMAIN-KEYWORD,baidu,DIRECT
DOMAIN-SUFFIX,bdimg.com,DIRECT
DOMAIN-SUFFIX,bdstatic.com,DIRECT
DOMAIN-SUFFIX,bilibili.com,DIRECT
DOMAIN-SUFFIX,bilivideo.com,DIRECT
DOMAIN-SUFFIX,caiyunapp.com,DIRECT
DOMAIN-SUFFIX,clouddn.com,DIRECT
DOMAIN-SUFFIX,cnbeta.com,DIRECT
DOMAIN-SUFFIX,cnbetacdn.com,DIRECT
DOMAIN-SUFFIX,cootekservice.com,DIRECT
DOMAIN-SUFFIX,csdn.net,DIRECT
DOMAIN-SUFFIX,ctrip.com,DIRECT
DOMAIN-SUFFIX,dgtle.com,DIRECT
DOMAIN-SUFFIX,dianping.com,DIRECT
DOMAIN-SUFFIX,douban.com,DIRECT
DOMAIN-SUFFIX,doubanio.com,DIRECT
DOMAIN-SUFFIX,duokan.com,DIRECT
DOMAIN-SUFFIX,easou.com,DIRECT
DOMAIN-SUFFIX,ele.me,DIRECT
DOMAIN-SUFFIX,feng.com,DIRECT
DOMAIN-SUFFIX,fir.im,DIRECT
DOMAIN-SUFFIX,frdic.com,DIRECT
DOMAIN-SUFFIX,g-cores.com,DIRECT
DOMAIN-SUFFIX,godic.net,DIRECT
DOMAIN-SUFFIX,gtimg.com,DIRECT
DOMAIN,cdn.hockeyapp.net,DIRECT
DOMAIN-SUFFIX,hongxiu.com,DIRECT
DOMAIN-SUFFIX,hxcdn.net,DIRECT
DOMAIN-SUFFIX,iciba.com,DIRECT
DOMAIN-SUFFIX,ifeng.com,DIRECT
DOMAIN-SUFFIX,ifengimg.com,DIRECT
DOMAIN-SUFFIX,ipip.net,DIRECT
DOMAIN-SUFFIX,iqiyi.com,DIRECT
DOMAIN-SUFFIX,jd.com,DIRECT
DOMAIN-SUFFIX,jianshu.com,DIRECT
DOMAIN-SUFFIX,knewone.com,DIRECT
DOMAIN-SUFFIX,le.com,DIRECT
DOMAIN-SUFFIX,lecloud.com,DIRECT
DOMAIN-SUFFIX,lemicp.com,DIRECT
DOMAIN-SUFFIX,licdn.com,DIRECT
DOMAIN-SUFFIX,luoo.net,DIRECT
DOMAIN-SUFFIX,meituan.com,DIRECT
DOMAIN-SUFFIX,meituan.net,DIRECT
DOMAIN-SUFFIX,mi.com,DIRECT
DOMAIN-SUFFIX,miaopai.com,DIRECT
DOMAIN-SUFFIX,microsoft.com,DIRECT
DOMAIN-SUFFIX,microsoftonline.com,DIRECT
DOMAIN-SUFFIX,miui.com,DIRECT
DOMAIN-SUFFIX,miwifi.com,DIRECT
DOMAIN-SUFFIX,mob.com,DIRECT
DOMAIN-SUFFIX,netease.com,DIRECT
DOMAIN-SUFFIX,office.com,DIRECT
DOMAIN-SUFFIX,office365.com,DIRECT
DOMAIN-KEYWORD,officecdn,DIRECT
DOMAIN-SUFFIX,oschina.net,DIRECT
DOMAIN-SUFFIX,ppsimg.com,DIRECT
DOMAIN-SUFFIX,pstatp.com,DIRECT
DOMAIN-SUFFIX,qcloud.com,DIRECT
DOMAIN-SUFFIX,qdaily.com,DIRECT
DOMAIN-SUFFIX,qdmm.com,DIRECT
DOMAIN-SUFFIX,qhimg.com,DIRECT
DOMAIN-SUFFIX,qhres.com,DIRECT
DOMAIN-SUFFIX,qidian.com,DIRECT
DOMAIN-SUFFIX,qihucdn.com,DIRECT
DOMAIN-SUFFIX,qiniu.com,DIRECT
DOMAIN-SUFFIX,qiniucdn.com,DIRECT
DOMAIN-SUFFIX,qiyipic.com,DIRECT
DOMAIN-SUFFIX,qq.com,DIRECT
DOMAIN-SUFFIX,qqurl.com,DIRECT
DOMAIN-SUFFIX,rarbg.to,DIRECT
DOMAIN-SUFFIX,ruguoapp.com,DIRECT
DOMAIN-SUFFIX,segmentfault.com,DIRECT
DOMAIN-SUFFIX,sinaapp.com,DIRECT
DOMAIN-SUFFIX,smzdm.com,DIRECT
DOMAIN-SUFFIX,snapdrop.net,DIRECT
DOMAIN-SUFFIX,sogou.com,DIRECT
DOMAIN-SUFFIX,sogoucdn.com,DIRECT
DOMAIN-SUFFIX,sohu.com,DIRECT
DOMAIN-SUFFIX,soku.com,DIRECT
DOMAIN-SUFFIX,speedtest.net,DIRECT
DOMAIN-SUFFIX,sspai.com,DIRECT
DOMAIN-SUFFIX,suning.com,DIRECT
DOMAIN-SUFFIX,taobao.com,DIRECT
DOMAIN-SUFFIX,tencent.com,DIRECT
DOMAIN-SUFFIX,tenpay.com,DIRECT
DOMAIN-SUFFIX,tianyancha.com,DIRECT
DOMAIN-SUFFIX,tmall.com,DIRECT
DOMAIN-SUFFIX,tudou.com,DIRECT
DOMAIN-SUFFIX,umetrip.com,DIRECT
DOMAIN-SUFFIX,upaiyun.com,DIRECT
DOMAIN-SUFFIX,upyun.com,DIRECT
DOMAIN-SUFFIX,veryzhun.com,DIRECT
DOMAIN-SUFFIX,weather.com,DIRECT
DOMAIN-SUFFIX,weibo.com,DIRECT
DOMAIN-SUFFIX,xiami.com,DIRECT
DOMAIN-SUFFIX,xiami.net,DIRECT
DOMAIN-SUFFIX,xiaomicp.com,DIRECT
DOMAIN-SUFFIX,ximalaya.com,DIRECT
DOMAIN-SUFFIX,xmcdn.com,DIRECT
DOMAIN-SUFFIX,xunlei.com,DIRECT
DOMAIN-SUFFIX,yhd.com,DIRECT
DOMAIN-SUFFIX,yihaodianimg.com,DIRECT
DOMAIN-SUFFIX,yinxiang.com,DIRECT
DOMAIN-SUFFIX,ykimg.com,DIRECT
DOMAIN-SUFFIX,youdao.com,DIRECT
DOMAIN-SUFFIX,youku.com,DIRECT
DOMAIN-SUFFIX,zealer.com,DIRECT
DOMAIN-SUFFIX,zhihu.com,DIRECT
DOMAIN-SUFFIX,zhimg.com,DIRECT
DOMAIN-SUFFIX,zimuzu.tv,DIRECT
DOMAIN-SUFFIX,zoho.com,DIRECT
DOMAIN-KEYWORD,amazon,__MAIN_GROUP__
DOMAIN-KEYWORD,google,__MAIN_GROUP__
DOMAIN-KEYWORD,gmail,__MAIN_GROUP__
DOMAIN-KEYWORD,youtube,__MAIN_GROUP__
DOMAIN-KEYWORD,facebook,__MAIN_GROUP__
DOMAIN-SUFFIX,fb.me,__MAIN_GROUP__
DOMAIN-SUFFIX,fbcdn.net,__MAIN_GROUP__
DOMAIN-KEYWORD,twitter,__MAIN_GROUP__
DOMAIN-KEYWORD,instagram,__MAIN_GROUP__
DOMAIN-KEYWORD,dropbox,__MAIN_GROUP__
DOMAIN-SUFFIX,twimg.com,__MAIN_GROUP__
DOMAIN-KEYWORD,blogspot,__MAIN_GROUP__
DOMAIN-SUFFIX,youtu.be,__MAIN_GROUP__
DOMAIN-KEYWORD,whatsapp,__MAIN_GROUP__
DOMAIN-KEYWORD,admarvel,REJECT
DOMAIN-KEYWORD,admaster,REJECT
DOMAIN-KEYWORD,adsage,REJECT
DOMAIN-KEYWORD,adsmogo,REJECT
DOMAIN-KEYWORD,adsrvmedia,REJECT
DOMAIN-KEYWORD,adwords,REJECT
DOMAIN-KEYWORD,adservice,REJECT
DOMAIN-SUFFIX,appsflyer.com,REJECT
DOMAIN-KEYWORD,domob,REJECT
DOMAIN-SUFFIX,doubleclick.net,REJECT
DOMAIN-KEYWORD,duomeng,REJECT
DOMAIN-KEYWORD,dwtrack,REJECT
DOMAIN-KEYWORD,guanggao,REJECT
DOMAIN-KEYWORD,lianmeng,REJECT
DOMAIN-SUFFIX,mmstat.com,REJECT
DOMAIN-KEYWORD,mopub,REJECT
DOMAIN-KEYWORD,omgmta,REJECT
DOMAIN-KEYWORD,openx,REJECT
DOMAIN-KEYWORD,partnerad,REJECT
DOMAIN-KEYWORD,pingfore,REJECT
DOMAIN-KEYWORD,supersonicads,REJECT
DOMAIN-KEYWORD,uedas,REJECT
DOMAIN-KEYWORD,umeng,REJECT
DOMAIN-KEYWORD,usage,REJECT
DOMAIN-SUFFIX,vungle.com,REJECT
DOMAIN-KEYWORD,wlmonitor,REJECT
DOMAIN-KEYWORD,zjtoolbar,REJECT
DOMAIN-SUFFIX,9to5mac.com,__MAIN_GROUP__
DOMAIN-SUFFIX,abpchina.org,__MAIN_GROUP__
DOMAIN-SUFFIX,adblockplus.org,__MAIN_GROUP__
DOMAIN-SUFFIX,adobe.com,__MAIN_GROUP__
DOMAIN-SUFFIX,akamaized.net,__MAIN_GROUP__
DOMAIN-SUFFIX,alfredapp.com,__MAIN_GROUP__
DOMAIN-SUFFIX,amplitude.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ampproject.org,__MAIN_GROUP__
DOMAIN-SUFFIX,android.com,__MAIN_GROUP__
DOMAIN-SUFFIX,angularjs.org,__MAIN_GROUP__
DOMAIN-SUFFIX,aolcdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,apkpure.com,__MAIN_GROUP__
DOMAIN-SUFFIX,appledaily.com,__MAIN_GROUP__
DOMAIN-SUFFIX,appshopper.com,__MAIN_GROUP__
DOMAIN-SUFFIX,appspot.com,__MAIN_GROUP__
DOMAIN-SUFFIX,arcgis.com,__MAIN_GROUP__
DOMAIN-SUFFIX,archive.org,__MAIN_GROUP__
DOMAIN-SUFFIX,armorgames.com,__MAIN_GROUP__
DOMAIN-SUFFIX,aspnetcdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,att.com,__MAIN_GROUP__
DOMAIN-SUFFIX,awsstatic.com,__MAIN_GROUP__
DOMAIN-SUFFIX,azureedge.net,__MAIN_GROUP__
DOMAIN-SUFFIX,azurewebsites.net,__MAIN_GROUP__
DOMAIN-SUFFIX,bing.com,__MAIN_GROUP__
DOMAIN-SUFFIX,bintray.com,__MAIN_GROUP__
DOMAIN-SUFFIX,bit.com,__MAIN_GROUP__
DOMAIN-SUFFIX,bit.ly,__MAIN_GROUP__
DOMAIN-SUFFIX,bitbucket.org,__MAIN_GROUP__
DOMAIN-SUFFIX,bjango.com,__MAIN_GROUP__
DOMAIN-SUFFIX,bkrtx.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blog.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blogcdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blogger.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blogsmithmedia.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blogspot.com,__MAIN_GROUP__
DOMAIN-SUFFIX,blogspot.hk,__MAIN_GROUP__
DOMAIN-SUFFIX,bloomberg.com,__MAIN_GROUP__
DOMAIN-SUFFIX,box.com,__MAIN_GROUP__
DOMAIN-SUFFIX,box.net,__MAIN_GROUP__
DOMAIN-SUFFIX,cachefly.net,__MAIN_GROUP__
DOMAIN-SUFFIX,chromium.org,__MAIN_GROUP__
DOMAIN-SUFFIX,cl.ly,__MAIN_GROUP__
DOMAIN-SUFFIX,cloudflare.com,__MAIN_GROUP__
DOMAIN-SUFFIX,cloudfront.net,__MAIN_GROUP__
DOMAIN-SUFFIX,cloudmagic.com,__MAIN_GROUP__
DOMAIN-SUFFIX,cmail19.com,__MAIN_GROUP__
DOMAIN-SUFFIX,cnet.com,__MAIN_GROUP__
DOMAIN-SUFFIX,cocoapods.org,__MAIN_GROUP__
DOMAIN-SUFFIX,comodoca.com,__MAIN_GROUP__
DOMAIN-SUFFIX,crashlytics.com,__MAIN_GROUP__
DOMAIN-SUFFIX,culturedcode.com,__MAIN_GROUP__
DOMAIN-SUFFIX,d.pr,__MAIN_GROUP__
DOMAIN-SUFFIX,danilo.to,__MAIN_GROUP__
DOMAIN-SUFFIX,dayone.me,__MAIN_GROUP__
DOMAIN-SUFFIX,db.tt,__MAIN_GROUP__
DOMAIN-SUFFIX,deskconnect.com,__MAIN_GROUP__
DOMAIN-SUFFIX,disq.us,__MAIN_GROUP__
DOMAIN-SUFFIX,disqus.com,__MAIN_GROUP__
DOMAIN-SUFFIX,disquscdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,dnsimple.com,__MAIN_GROUP__
DOMAIN-SUFFIX,docker.com,__MAIN_GROUP__
DOMAIN-SUFFIX,dribbble.com,__MAIN_GROUP__
DOMAIN-SUFFIX,droplr.com,__MAIN_GROUP__
DOMAIN-SUFFIX,duckduckgo.com,__MAIN_GROUP__
DOMAIN-SUFFIX,dueapp.com,__MAIN_GROUP__
DOMAIN-SUFFIX,dytt8.net,__MAIN_GROUP__
DOMAIN-SUFFIX,edgecastcdn.net,__MAIN_GROUP__
DOMAIN-SUFFIX,edgekey.net,__MAIN_GROUP__
DOMAIN-SUFFIX,edgesuite.net,__MAIN_GROUP__
DOMAIN-SUFFIX,engadget.com,__MAIN_GROUP__
DOMAIN-SUFFIX,entrust.net,__MAIN_GROUP__
DOMAIN-SUFFIX,eurekavpt.com,__MAIN_GROUP__
DOMAIN-SUFFIX,evernote.com,__MAIN_GROUP__
DOMAIN-SUFFIX,fabric.io,__MAIN_GROUP__
DOMAIN-SUFFIX,fast.com,__MAIN_GROUP__
DOMAIN-SUFFIX,fastly.net,__MAIN_GROUP__
DOMAIN-SUFFIX,fc2.com,__MAIN_GROUP__
DOMAIN-SUFFIX,feedburner.com,__MAIN_GROUP__
DOMAIN-SUFFIX,feedly.com,__MAIN_GROUP__
DOMAIN-SUFFIX,feedsportal.com,__MAIN_GROUP__
DOMAIN-SUFFIX,fiftythree.com,__MAIN_GROUP__
DOMAIN-SUFFIX,firebaseio.com,__MAIN_GROUP__
DOMAIN-SUFFIX,flexibits.com,__MAIN_GROUP__
DOMAIN-SUFFIX,flickr.com,__MAIN_GROUP__
DOMAIN-SUFFIX,flipboard.com,__MAIN_GROUP__
DOMAIN-SUFFIX,g.co,__MAIN_GROUP__
DOMAIN-SUFFIX,gabia.net,__MAIN_GROUP__
DOMAIN-SUFFIX,geni.us,__MAIN_GROUP__
DOMAIN-SUFFIX,gfx.ms,__MAIN_GROUP__
DOMAIN-SUFFIX,ggpht.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ghostnoteapp.com,__MAIN_GROUP__
DOMAIN-SUFFIX,git.io,__MAIN_GROUP__
DOMAIN-KEYWORD,github,__MAIN_GROUP__
DOMAIN-SUFFIX,globalsign.com,__MAIN_GROUP__
DOMAIN-SUFFIX,gmodules.com,__MAIN_GROUP__
DOMAIN-SUFFIX,godaddy.com,__MAIN_GROUP__
DOMAIN-SUFFIX,golang.org,__MAIN_GROUP__
DOMAIN-SUFFIX,gongm.in,__MAIN_GROUP__
DOMAIN-SUFFIX,goo.gl,__MAIN_GROUP__
DOMAIN-SUFFIX,goodreaders.com,__MAIN_GROUP__
DOMAIN-SUFFIX,goodreads.com,__MAIN_GROUP__
DOMAIN-SUFFIX,gravatar.com,__MAIN_GROUP__
DOMAIN-SUFFIX,gstatic.com,__MAIN_GROUP__
DOMAIN-SUFFIX,gvt0.com,__MAIN_GROUP__
DOMAIN-SUFFIX,hockeyapp.net,__MAIN_GROUP__
DOMAIN-SUFFIX,hotmail.com,__MAIN_GROUP__
DOMAIN-SUFFIX,icons8.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ifixit.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ift.tt,__MAIN_GROUP__
DOMAIN-SUFFIX,ifttt.com,__MAIN_GROUP__
DOMAIN-SUFFIX,iherb.com,__MAIN_GROUP__
DOMAIN-SUFFIX,imageshack.us,__MAIN_GROUP__
DOMAIN-SUFFIX,img.ly,__MAIN_GROUP__
DOMAIN-SUFFIX,imgur.com,__MAIN_GROUP__
DOMAIN-SUFFIX,imore.com,__MAIN_GROUP__
DOMAIN-SUFFIX,instapaper.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ipn.li,__MAIN_GROUP__
DOMAIN-SUFFIX,is.gd,__MAIN_GROUP__
DOMAIN-SUFFIX,issuu.com,__MAIN_GROUP__
DOMAIN-SUFFIX,itgonglun.com,__MAIN_GROUP__
DOMAIN-SUFFIX,itun.es,__MAIN_GROUP__
DOMAIN-SUFFIX,ixquick.com,__MAIN_GROUP__
DOMAIN-SUFFIX,j.mp,__MAIN_GROUP__
DOMAIN-SUFFIX,js.revsci.net,__MAIN_GROUP__
DOMAIN-SUFFIX,jshint.com,__MAIN_GROUP__
DOMAIN-SUFFIX,jtvnw.net,__MAIN_GROUP__
DOMAIN-SUFFIX,justgetflux.com,__MAIN_GROUP__
DOMAIN-SUFFIX,kat.cr,__MAIN_GROUP__
DOMAIN-SUFFIX,klip.me,__MAIN_GROUP__
DOMAIN-SUFFIX,libsyn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,linkedin.com,__MAIN_GROUP__
DOMAIN-SUFFIX,line-apps.com,__MAIN_GROUP__
DOMAIN-SUFFIX,linode.com,__MAIN_GROUP__
DOMAIN-SUFFIX,lithium.com,__MAIN_GROUP__
DOMAIN-SUFFIX,littlehj.com,__MAIN_GROUP__
DOMAIN-SUFFIX,live.com,__MAIN_GROUP__
DOMAIN-SUFFIX,live.net,__MAIN_GROUP__
DOMAIN-SUFFIX,livefilestore.com,__MAIN_GROUP__
DOMAIN-SUFFIX,llnwd.net,__MAIN_GROUP__
DOMAIN-SUFFIX,macid.co,__MAIN_GROUP__
DOMAIN-SUFFIX,macromedia.com,__MAIN_GROUP__
DOMAIN-SUFFIX,macrumors.com,__MAIN_GROUP__
DOMAIN-SUFFIX,mashable.com,__MAIN_GROUP__
DOMAIN-SUFFIX,mathjax.org,__MAIN_GROUP__
DOMAIN-SUFFIX,medium.com,__MAIN_GROUP__
DOMAIN-SUFFIX,mega.co.nz,__MAIN_GROUP__
DOMAIN-SUFFIX,mega.nz,__MAIN_GROUP__
DOMAIN-SUFFIX,megaupload.com,__MAIN_GROUP__
DOMAIN-SUFFIX,microsofttranslator.com,__MAIN_GROUP__
DOMAIN-SUFFIX,mindnode.com,__MAIN_GROUP__
DOMAIN-SUFFIX,mobile01.com,__MAIN_GROUP__
DOMAIN-SUFFIX,modmyi.com,__MAIN_GROUP__
DOMAIN-SUFFIX,msedge.net,__MAIN_GROUP__
DOMAIN-SUFFIX,myfontastic.com,__MAIN_GROUP__
DOMAIN-SUFFIX,name.com,__MAIN_GROUP__
DOMAIN-SUFFIX,nextmedia.com,__MAIN_GROUP__
DOMAIN-SUFFIX,nsstatic.net,__MAIN_GROUP__
DOMAIN-SUFFIX,nssurge.com,__MAIN_GROUP__
DOMAIN-SUFFIX,nyt.com,__MAIN_GROUP__
DOMAIN-SUFFIX,nytimes.com,__MAIN_GROUP__
DOMAIN-SUFFIX,omnigroup.com,__MAIN_GROUP__
DOMAIN-SUFFIX,onedrive.com,__MAIN_GROUP__
DOMAIN-SUFFIX,onenote.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ooyala.com,__MAIN_GROUP__
DOMAIN-SUFFIX,openvpn.net,__MAIN_GROUP__
DOMAIN-SUFFIX,openwrt.org,__MAIN_GROUP__
DOMAIN-SUFFIX,orkut.com,__MAIN_GROUP__
DOMAIN-SUFFIX,osxdaily.com,__MAIN_GROUP__
DOMAIN-SUFFIX,outlook.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ow.ly,__MAIN_GROUP__
DOMAIN-SUFFIX,paddleapi.com,__MAIN_GROUP__
DOMAIN-SUFFIX,parallels.com,__MAIN_GROUP__
DOMAIN-SUFFIX,parse.com,__MAIN_GROUP__
DOMAIN-SUFFIX,pdfexpert.com,__MAIN_GROUP__
DOMAIN-SUFFIX,periscope.tv,__MAIN_GROUP__
DOMAIN-SUFFIX,pinboard.in,__MAIN_GROUP__
DOMAIN-SUFFIX,pinterest.com,__MAIN_GROUP__
DOMAIN-SUFFIX,pixelmator.com,__MAIN_GROUP__
DOMAIN-SUFFIX,pixiv.net,__MAIN_GROUP__
DOMAIN-SUFFIX,playpcesor.com,__MAIN_GROUP__
DOMAIN-SUFFIX,playstation.com,__MAIN_GROUP__
DOMAIN-SUFFIX,playstation.com.hk,__MAIN_GROUP__
DOMAIN-SUFFIX,playstation.net,__MAIN_GROUP__
DOMAIN-SUFFIX,playstationnetwork.com,__MAIN_GROUP__
DOMAIN-SUFFIX,pushwoosh.com,__MAIN_GROUP__
DOMAIN-SUFFIX,rime.im,__MAIN_GROUP__
DOMAIN-SUFFIX,servebom.com,__MAIN_GROUP__
DOMAIN-SUFFIX,sfx.ms,__MAIN_GROUP__
DOMAIN-SUFFIX,shadowsocks.org,__MAIN_GROUP__
DOMAIN-SUFFIX,sharethis.com,__MAIN_GROUP__
DOMAIN-SUFFIX,shazam.com,__MAIN_GROUP__
DOMAIN-SUFFIX,skype.com,__MAIN_GROUP__
DOMAIN-SUFFIX,smartmailcloud.com,__MAIN_GROUP__
DOMAIN-SUFFIX,sndcdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,sony.com,__MAIN_GROUP__
DOMAIN-SUFFIX,soundcloud.com,__MAIN_GROUP__
DOMAIN-SUFFIX,sourceforge.net,__MAIN_GROUP__
DOMAIN-SUFFIX,spotify.com,__MAIN_GROUP__
DOMAIN-SUFFIX,squarespace.com,__MAIN_GROUP__
DOMAIN-SUFFIX,sstatic.net,__MAIN_GROUP__
DOMAIN-SUFFIX,st.luluku.pw,__MAIN_GROUP__
DOMAIN-SUFFIX,stackoverflow.com,__MAIN_GROUP__
DOMAIN-SUFFIX,startpage.com,__MAIN_GROUP__
DOMAIN-SUFFIX,staticflickr.com,__MAIN_GROUP__
DOMAIN-SUFFIX,steamcommunity.com,__MAIN_GROUP__
DOMAIN-SUFFIX,symauth.com,__MAIN_GROUP__
DOMAIN-SUFFIX,symcb.com,__MAIN_GROUP__
DOMAIN-SUFFIX,symcd.com,__MAIN_GROUP__
DOMAIN-SUFFIX,tapbots.com,__MAIN_GROUP__
DOMAIN-SUFFIX,tapbots.net,__MAIN_GROUP__
DOMAIN-SUFFIX,tdesktop.com,__MAIN_GROUP__
DOMAIN-SUFFIX,techcrunch.com,__MAIN_GROUP__
DOMAIN-SUFFIX,techsmith.com,__MAIN_GROUP__
DOMAIN-SUFFIX,thepiratebay.org,__MAIN_GROUP__
DOMAIN-SUFFIX,theverge.com,__MAIN_GROUP__
DOMAIN-SUFFIX,time.com,__MAIN_GROUP__
DOMAIN-SUFFIX,timeinc.net,__MAIN_GROUP__
DOMAIN-SUFFIX,tiny.cc,__MAIN_GROUP__
DOMAIN-SUFFIX,tinypic.com,__MAIN_GROUP__
DOMAIN-SUFFIX,tmblr.co,__MAIN_GROUP__
DOMAIN-SUFFIX,todoist.com,__MAIN_GROUP__
DOMAIN-SUFFIX,trello.com,__MAIN_GROUP__
DOMAIN-SUFFIX,trustasiassl.com,__MAIN_GROUP__
DOMAIN-SUFFIX,tumblr.co,__MAIN_GROUP__
DOMAIN-SUFFIX,tumblr.com,__MAIN_GROUP__
DOMAIN-SUFFIX,tweetdeck.com,__MAIN_GROUP__
DOMAIN-SUFFIX,tweetmarker.net,__MAIN_GROUP__
DOMAIN-SUFFIX,twitch.tv,__MAIN_GROUP__
DOMAIN-SUFFIX,txmblr.com,__MAIN_GROUP__
DOMAIN-SUFFIX,typekit.net,__MAIN_GROUP__
DOMAIN-SUFFIX,ubertags.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ublock.org,__MAIN_GROUP__
DOMAIN-SUFFIX,ubnt.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ulyssesapp.com,__MAIN_GROUP__
DOMAIN-SUFFIX,urchin.com,__MAIN_GROUP__
DOMAIN-SUFFIX,usertrust.com,__MAIN_GROUP__
DOMAIN-SUFFIX,v.gd,__MAIN_GROUP__
DOMAIN-SUFFIX,v2ex.com,__MAIN_GROUP__
DOMAIN-SUFFIX,vimeo.com,__MAIN_GROUP__
DOMAIN-SUFFIX,vimeocdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,vine.co,__MAIN_GROUP__
DOMAIN-SUFFIX,vivaldi.com,__MAIN_GROUP__
DOMAIN-SUFFIX,vox-cdn.com,__MAIN_GROUP__
DOMAIN-SUFFIX,vsco.co,__MAIN_GROUP__
DOMAIN-SUFFIX,vultr.com,__MAIN_GROUP__
DOMAIN-SUFFIX,w.org,__MAIN_GROUP__
DOMAIN-SUFFIX,w3schools.com,__MAIN_GROUP__
DOMAIN-SUFFIX,webtype.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wikiwand.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wikileaks.org,__MAIN_GROUP__
DOMAIN-SUFFIX,wikimedia.org,__MAIN_GROUP__
DOMAIN-SUFFIX,wikipedia.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wikipedia.org,__MAIN_GROUP__
DOMAIN-SUFFIX,windows.com,__MAIN_GROUP__
DOMAIN-SUFFIX,windows.net,__MAIN_GROUP__
DOMAIN-SUFFIX,wire.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wordpress.com,__MAIN_GROUP__
DOMAIN-SUFFIX,workflowy.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wp.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wsj.com,__MAIN_GROUP__
DOMAIN-SUFFIX,wsj.net,__MAIN_GROUP__
DOMAIN-SUFFIX,xda-developers.com,__MAIN_GROUP__
DOMAIN-SUFFIX,xeeno.com,__MAIN_GROUP__
DOMAIN-SUFFIX,xiti.com,__MAIN_GROUP__
DOMAIN-SUFFIX,yahoo.com,__MAIN_GROUP__
DOMAIN-SUFFIX,yimg.com,__MAIN_GROUP__
DOMAIN-SUFFIX,ying.com,__MAIN_GROUP__
DOMAIN-SUFFIX,yoyo.org,__MAIN_GROUP__
DOMAIN-SUFFIX,ytimg.com,__MAIN_GROUP__
DOMAIN-SUFFIX,telegra.ph,__MAIN_GROUP__
DOMAIN-SUFFIX,telegram.org,__MAIN_GROUP__
IP-CIDR,91.108.4.0/22,__MAIN_GROUP__,no-resolve
IP-CIDR,91.108.8.0/21,__MAIN_GROUP__,no-resolve
IP-CIDR,91.108.16.0/22,__MAIN_GROUP__,no-resolve
IP-CIDR,91.108.56.0/22,__MAIN_GROUP__,no-resolve
IP-CIDR,149.154.160.0/20,__MAIN_GROUP__,no-resolve
IP-CIDR6,2001:67c:4e8::/48,__MAIN_GROUP__,no-resolve
IP-CIDR6,2001:b28:f23d::/48,__MAIN_GROUP__,no-resolve
IP-CIDR6,2001:b28:f23f::/48,__MAIN_GROUP__,no-resolve
IP-CIDR,120.232.181.162/32,__MAIN_GROUP__,no-resolve
IP-CIDR,120.241.147.226/32,__MAIN_GROUP__,no-resolve
IP-CIDR,120.253.253.226/32,__MAIN_GROUP__,no-resolve
IP-CIDR,120.253.255.162/32,__MAIN_GROUP__,no-resolve
IP-CIDR,120.253.255.34/32,__MAIN_GROUP__,no-resolve
IP-CIDR,120.253.255.98/32,__MAIN_GROUP__,no-resolve
IP-CIDR,180.163.150.162/32,__MAIN_GROUP__,no-resolve
IP-CIDR,180.163.150.34/32,__MAIN_GROUP__,no-resolve
IP-CIDR,180.163.151.162/32,__MAIN_GROUP__,no-resolve
IP-CIDR,180.163.151.34/32,__MAIN_GROUP__,no-resolve
IP-CIDR,203.208.39.0/24,__MAIN_GROUP__,no-resolve
IP-CIDR,203.208.40.0/24,__MAIN_GROUP__,no-resolve
IP-CIDR,203.208.41.0/24,__MAIN_GROUP__,no-resolve
IP-CIDR,203.208.43.0/24,__MAIN_GROUP__,no-resolve
IP-CIDR,203.208.50.0/24,__MAIN_GROUP__,no-resolve
IP-CIDR,220.181.174.162/32,__MAIN_GROUP__,no-resolve
IP-CIDR,220.181.174.226/32,__MAIN_GROUP__,no-resolve
IP-CIDR,220.181.174.34/32,__MAIN_GROUP__,no-resolve
DOMAIN,injections.adguard.org,DIRECT
DOMAIN,local.adguard.org,DIRECT
DOMAIN-SUFFIX,local,DIRECT
IP-CIDR,127.0.0.0/8,DIRECT
IP-CIDR,172.16.0.0/12,DIRECT
IP-CIDR,192.168.0.0/16,DIRECT
IP-CIDR,10.0.0.0/8,DIRECT
IP-CIDR,17.0.0.0/8,DIRECT
IP-CIDR,100.64.0.0/10,DIRECT
IP-CIDR,224.0.0.0/4,DIRECT
IP-CIDR6,fe80::/10,DIRECT
DOMAIN-SUFFIX,cn,DIRECT
DOMAIN-KEYWORD,-cn,DIRECT
GEOIP,CN,DIRECT
MATCH,__FINAL_GROUP__
`.trim().split(/\r?\n/);

function buildProxyRules(mainGroup, enableAdblock) {
  const rules = PROXY_RULES_TEMPLATE.map((line) =>
    line
      .replace(/__MAIN_GROUP__/g, mainGroup)
      .replace(/__FINAL_GROUP__/g, FINAL_GROUP_NAME)
  );

  // 广告拦截关闭时，移除第一条广告规则
  return enableAdblock ? rules : rules.slice(1);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    main,
    Compatible_With_Bettbox,
    ruleOptionsEnable,
  };
}
