'use strict';

const COUNTRY_CACHE_TTL_MS = 60 * 1000;
const REGIONS_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Self-contained factory so the exact same normalization and evaluation logic
 * runs both in Node (main process) and inside CDP browser snippets.
 */
function createQuestRegionHelpers() {
  const UK_INFO = { name: 'Vương quốc Anh (UK)', flag: '🇬🇧', code: 'GB' };
  const COUNTRY_MAP = {
    US: { name: 'Hoa Kỳ', flag: '🇺🇸', code: 'US' },
    GB: UK_INFO,
    UK: UK_INFO,
    DE: { name: 'Đức', flag: '🇩🇪', code: 'DE' },
    FR: { name: 'Pháp', flag: '🇫🇷', code: 'FR' },
    CA: { name: 'Canada', flag: '🇨🇦', code: 'CA' },
    JP: { name: 'Nhật Bản', flag: '🇯🇵', code: 'JP' },
    BR: { name: 'Brazil', flag: '🇧🇷', code: 'BR' },
    AU: { name: 'Úc', flag: '🇦🇺', code: 'AU' },
    KR: { name: 'Hàn Quốc', flag: '🇰🇷', code: 'KR' },
    NL: { name: 'Hà Lan', flag: '🇳🇱', code: 'NL' },
    TR: { name: 'Thổ Nhĩ Kỳ', flag: '🇹🇷', code: 'TR' },
    VN: { name: 'Việt Nam', flag: '🇻🇳', code: 'VN' },
    SG: { name: 'Singapore', flag: '🇸🇬', code: 'SG' },
    ID: { name: 'Indonesia', flag: '🇮🇩', code: 'ID' },
    MY: { name: 'Malaysia', flag: '🇲🇾', code: 'MY' },
    PH: { name: 'Philippines', flag: '🇵🇭', code: 'PH' },
    TH: { name: 'Thái Lan', flag: '🇹🇭', code: 'TH' },
    TW: { name: 'Đài Loan', flag: '🇹🇼', code: 'TW' },
    HK: { name: 'Hồng Kông', flag: '🇭🇰', code: 'HK' },
    IN: { name: 'Ấn Độ', flag: '🇮🇳', code: 'IN' },
    ES: { name: 'Tây Ban Nha', flag: '🇪🇸', code: 'ES' },
    IT: { name: 'Ý', flag: '🇮🇹', code: 'IT' },
    PL: { name: 'Ba Lan', flag: '🇵🇱', code: 'PL' },
    SE: { name: 'Thụy Điển', flag: '🇸🇪', code: 'SE' },
    NO: { name: 'Na Uy', flag: '🇳🇴', code: 'NO' },
    FI: { name: 'Phần Lan', flag: '🇫🇮', code: 'FI' },
    DK: { name: 'Đan Mạch', flag: '🇩🇰', code: 'DK' },
    PT: { name: 'Bồ Đào Nha', flag: '🇵🇹', code: 'PT' },
    RO: { name: 'Romania', flag: '🇷🇴', code: 'RO' },
    MX: { name: 'Mexico', flag: '🇲🇽', code: 'MX' },
    AR: { name: 'Argentina', flag: '🇦🇷', code: 'AR' },
    RU: { name: 'Nga', flag: '🇷🇺', code: 'RU' },
    UA: { name: 'Ukraine', flag: '🇺🇦', code: 'UA' },
  };

  function normalizeCountryCode(code) {
    if (typeof code !== 'string') return null;
    const upper = code.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(upper)) return null;
    if (upper === 'XX' || upper === 'ZZ' || upper === 'T1') return null;
    return upper === 'UK' ? 'GB' : upper;
  }

  function normalizeCountryList(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const code = normalizeCountryCode(item);
      if (code && !seen.has(code)) {
        seen.add(code);
        out.push(code);
      }
    }
    return out;
  }

  function getCountryInfo(code) {
    const norm = normalizeCountryCode(code);
    if (!norm) return null;
    return COUNTRY_MAP[norm] || { name: norm, flag: '🌍', code: norm };
  }

  function extractDiscordRegionRestrictions(quest) {
    const cfg = quest && quest.config ? quest.config : (quest || {});
    const loc = cfg.locationRestriction || cfg.location_restriction || cfg.locationRestrictions ||
      (quest && (quest.locationRestriction || quest.location_restriction || quest.locationRestrictions)) || {};
    const rawAllow = Array.isArray(loc.allowList) ? loc.allowList
      : (Array.isArray(loc.allow_list) ? loc.allow_list : null);
    const rawBlock = Array.isArray(loc.blockList) ? loc.blockList
      : (Array.isArray(loc.block_list) ? loc.block_list : []);
    const targeting = cfg.targeting || cfg.targetedContent ||
      (quest && (quest.targeting || quest.targetedContent)) || {};
    const rawTargeted = Array.isArray(targeting.countries) ? targeting.countries
      : (Array.isArray(targeting.countryCodes) ? targeting.countryCodes : null);
    const allowList = normalizeCountryList(rawAllow);
    const targetedCountries = normalizeCountryList(rawTargeted);
    const blockList = normalizeCountryList(rawBlock);
    const allowed = allowList.length > 0 ? allowList : targetedCountries;
    return { allowList, targetedCountries, blockList, allowed };
  }

  function lookupRegionEntry(regionMap, questId) {
    if (!regionMap || questId == null) return null;
    const key = String(questId);
    if (typeof regionMap.get === 'function') return regionMap.get(key) || null;
    if (typeof regionMap === 'object' && Object.prototype.hasOwnProperty.call(regionMap, key)) {
      return regionMap[key] || null;
    }
    return null;
  }

  function evaluateQuestRegion(quest, regionMap, currentCountry) {
    const country = normalizeCountryCode(currentCountry);
    if (!country) {
      return {
        outOfRegion: false,
        vpnRequired: false,
        targetCountry: null,
        targetCountryName: null,
        targetCountryFlag: null,
        vpnNote: null,
        currentCountry: null,
      };
    }

    const status = (quest && (quest.userStatus || quest.user_status)) || {};
    const isEnrolled = Boolean(quest && (quest.enrolled || quest.enrolledAt || status.enrolledAt || status.enrolled_at));
    const isCompleted = Boolean(quest && (quest.completedAt || status.completedAt || status.completed_at));
    const isClaimed = Boolean(quest && (quest.claimedAt || status.claimedAt || status.claimed_at));
    const preserveQuest = isEnrolled || isCompleted || isClaimed;

    const discordReg = extractDiscordRegionRestrictions(quest);
    const discordBlocked =
      (discordReg.allowed.length > 0 && !discordReg.allowed.includes(country)) ||
      discordReg.blockList.includes(country);

    const regEntry = lookupRegionEntry(regionMap, quest && quest.id);
    const hasApiEntry = !!(regEntry && typeof regEntry === 'object');
    const apiIsGlobal = hasApiEntry && regEntry.is_global === true;
    const apiInclude = hasApiEntry && !apiIsGlobal
      ? normalizeCountryList((regEntry.regions && regEntry.regions.include) || regEntry.include)
      : [];
    const apiExclude = hasApiEntry && !apiIsGlobal
      ? normalizeCountryList((regEntry.regions && regEntry.regions.exclude) || regEntry.exclude)
      : [];
    const apiBlocked = hasApiEntry && !apiIsGlobal && (
      (apiInclude.length > 0 && !apiInclude.includes(country)) ||
      apiExclude.includes(country)
    );

    const restricted = discordBlocked || apiBlocked;
    if (!restricted || preserveQuest) {
      return {
        outOfRegion: false,
        vpnRequired: false,
        targetCountry: null,
        targetCountryName: null,
        targetCountryFlag: null,
        vpnNote: null,
        currentCountry: country,
      };
    }

    const allowPool = discordBlocked && discordReg.allowed.length > 0
      ? discordReg.allowed
      : (apiBlocked && apiInclude.length > 0
        ? apiInclude
        : (discordReg.allowed.length > 0 ? discordReg.allowed : apiInclude));
    const preferredOrder = ['US', 'DE', 'GB', 'CA', 'FR', 'JP', 'AU'];
    const blockedSet = new Set([...discordReg.blockList, ...apiExclude]);
    let targetCode = null;
    if (allowPool.length > 0) {
      targetCode = preferredOrder.find(c => allowPool.includes(c) && !blockedSet.has(c)) ||
        allowPool.find(c => !blockedSet.has(c)) ||
        allowPool[0];
    } else {
      targetCode = preferredOrder.find(c => !blockedSet.has(c)) || 'US';
    }
    const info = getCountryInfo(targetCode) || { name: targetCode, flag: '🌍', code: targetCode };

    return {
      outOfRegion: true,
      vpnRequired: true,
      targetCountry: info.code,
      targetCountryName: info.name,
      targetCountryFlag: info.flag,
      vpnNote: 'Nhiệm vụ này bị giới hạn khu vực. Bạn có thể kết nối VPN tới ' +
        info.flag + ' ' + info.name + ' (' + info.code + ') để thực hiện.',
      currentCountry: country,
    };
  }

  return {
    COUNTRY_MAP,
    normalizeCountryCode,
    normalizeCountryList,
    getCountryInfo,
    extractDiscordRegionRestrictions,
    evaluateQuestRegion,
  };
}

const helpers = createQuestRegionHelpers();

function defaultFetcher(...args) {
  try {
    const electron = require('electron');
    if (electron && electron.net && typeof electron.net.fetch === 'function') {
      return electron.net.fetch(...args);
    }
  } catch { /* fall through to global fetch */ }
  if (typeof fetch === 'function') return fetch(...args);
  return Promise.reject(new Error('No fetch implementation available'));
}

function serializeRegionMap(regionMap) {
  if (!regionMap) return null;
  const out = {};
  const entries = typeof regionMap.entries === 'function'
    ? regionMap.entries()
    : Object.entries(regionMap);
  for (const [id, entry] of entries) {
    if (!id || !entry || typeof entry !== 'object') continue;
    out[String(id)] = {
      is_global: entry.is_global === true,
      regions: {
        include: helpers.normalizeCountryList(entry.regions?.include || entry.include),
        exclude: helpers.normalizeCountryList(entry.regions?.exclude || entry.exclude),
      },
    };
  }
  return out;
}

function createQuestRegionService({
  fetcher = defaultFetcher,
  now = () => Date.now(),
  countryTtlMs = COUNTRY_CACHE_TTL_MS,
  regionsTtlMs = REGIONS_CACHE_TTL_MS,
} = {}) {
  let countryCache = null;
  let countryFlight = null;
  let countryEpoch = 0;

  let regionsCache = null;
  let regionsFlight = null;
  let regionsEpoch = 0;

  async function detectCountryFromNetwork() {
    try {
      const res = await fetcher('https://api.country.is/', { signal: AbortSignal.timeout(7000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const country = helpers.normalizeCountryCode(data?.country);
      const ip = typeof data?.ip === 'string' ? data.ip : null;
      if (country) {
        const info = helpers.getCountryInfo(country);
        return {
          ok: true,
          ip,
          country,
          countryName: info?.name || null,
          checkedAt: now(),
        };
      }
    } catch { /* fall through to ipapi.co fallback */ }

    try {
      const res = await fetcher('https://ipapi.co/json/', { signal: AbortSignal.timeout(7000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const country = helpers.normalizeCountryCode(data?.country_code || data?.country);
      const ip = typeof data?.ip === 'string' ? data.ip : null;
      if (!country && !ip) throw new Error('Missing country/IP');
      return {
        ok: true,
        ip,
        country,
        countryName: typeof data?.country_name === 'string' ? data.country_name : (helpers.getCountryInfo(country)?.name || null),
        checkedAt: now(),
      };
    } catch {
      return {
        ok: false,
        country: null,
        error: 'Không thể lấy thông tin IP/quốc gia. Hãy kiểm tra kết nối mạng hoặc VPN.',
      };
    }
  }

  async function getCurrentCountry({ force = false } = {}) {
    if (!force && countryCache && (now() - countryCache.checkedAt) < countryTtlMs) {
      return countryCache;
    }
    if (force) {
      countryCache = null;
      countryEpoch++;
    } else if (countryFlight) {
      return countryFlight;
    }
    const epoch = countryEpoch;
    const flight = detectCountryFromNetwork().then(result => {
      if (epoch === countryEpoch && result.ok && result.country) {
        countryCache = result;
      }
      return result;
    }).finally(() => {
      if (countryFlight === flight) countryFlight = null;
    });
    countryFlight = flight;
    return flight;
  }

  async function fetchRegionsFromNetwork() {
    try {
      const res = await fetcher('https://api.discordquest.com/api/regions', {
        credentials: 'omit',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error('Regions API HTTP ' + res.status);
      const rawRegions = await res.json();
      const regionArr = Array.isArray(rawRegions?.quests)
        ? rawRegions.quests
        : (Array.isArray(rawRegions) ? rawRegions : []);
      const regionMap = new Map();
      for (const item of regionArr) {
        if (!item?.id) continue;
        const id = String(item.id);
        regionMap.set(id, {
          ...item,
          id,
          is_global: item.is_global === true,
          show_age_gate: !!item.show_age_gate,
          regions: {
            include: helpers.normalizeCountryList(item.regions?.include || item.include),
            exclude: helpers.normalizeCountryList(item.regions?.exclude || item.exclude),
          },
        });
      }
      return {
        ok: true,
        fetchedAt: now(),
        regionMap,
        rawArray: regionArr,
      };
    } catch (err) {
      return {
        ok: false,
        fetchedAt: now(),
        regionMap: new Map(),
        rawArray: [],
        error: err?.message || 'Không thể tải dữ liệu khu vực nhiệm vụ.',
      };
    }
  }

  async function getQuestRegions({ force = false } = {}) {
    if (!force && regionsCache && (now() - regionsCache.fetchedAt) < regionsTtlMs) {
      return regionsCache;
    }
    if (force) {
      regionsEpoch++;
    } else if (regionsFlight) {
      return regionsFlight;
    }
    const epoch = regionsEpoch;
    const flight = fetchRegionsFromNetwork().then(result => {
      if (epoch === regionsEpoch && result.ok) {
        regionsCache = result;
      }
      return result;
    }).finally(() => {
      if (regionsFlight === flight) regionsFlight = null;
    });
    regionsFlight = flight;
    return flight;
  }

  function clearCache() {
    countryCache = null;
    countryFlight = null;
    countryEpoch++;
    regionsCache = null;
    regionsFlight = null;
    regionsEpoch++;
  }

  return {
    getCurrentCountry,
    getQuestRegions,
    clearCache,
  };
}

const sharedRegionService = createQuestRegionService();

function annotateQuestsWithRegion(quests, regionMap, currentCountry) {
  if (!Array.isArray(quests)) return [];
  return quests.map(quest => ({
    ...quest,
    ...helpers.evaluateQuestRegion(quest, regionMap, currentCountry),
  }));
}

module.exports = {
  COUNTRY_CACHE_TTL_MS,
  REGIONS_CACHE_TTL_MS,
  COUNTRY_MAP: helpers.COUNTRY_MAP,
  createQuestRegionHelpers,
  normalizeCountryCode: helpers.normalizeCountryCode,
  normalizeCountryList: helpers.normalizeCountryList,
  getCountryInfo: helpers.getCountryInfo,
  extractDiscordRegionRestrictions: helpers.extractDiscordRegionRestrictions,
  evaluateQuestRegion: helpers.evaluateQuestRegion,
  annotateQuestsWithRegion,
  serializeRegionMap,
  createQuestRegionService,
  sharedRegionService,
};
