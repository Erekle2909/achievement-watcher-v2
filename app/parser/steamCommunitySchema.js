'use strict';

/*
 * Keyless achievement schema from Steam's own community page.
 *
 * https://steamcommunity.com/stats/<appid>/achievements redirects to the
 * server-rendered /achievements/<appid> page, which embeds the full schema
 * (API name, localized name and description, hidden flag, icon files) as JSON
 * in <script id="valve-ssr-data">. Unlike steamhunters.com it is first-party,
 * needs no API key, no headless browser, and includes hidden descriptions.
 *
 * Returns achievements in the shape the rest of the app expects from
 * ISteamUserStats/GetSchemaForGame.
 */

const ICON_BASE = 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps';
const SSR_RE = /<script[^>]*\bid="valve-ssr-data"[^>]*>([\s\S]*?)<\/script>/;

// Find the object carrying `groups` for this app. The page nests it inside a
// JSON string (a dehydrated query cache), so string values that look like JSON
// are parsed and searched too. Searching instead of hard-coding the path keeps
// this working if Valve reshuffles the surrounding page state.
function findSchemaData(node, appid, depth = 0) {
  if (depth > 40 || node == null) return null;
  if (typeof node === 'string') {
    if (!node.includes('"groups"')) return null;
    try {
      return findSchemaData(JSON.parse(node), appid, depth + 1);
    } catch {
      return null;
    }
  }
  if (typeof node !== 'object') return null;
  if (Array.isArray(node.groups) && Number(node.appid) === Number(appid)) return node;
  for (const value of Object.values(node)) {
    const found = findSchemaData(value, appid, depth + 1);
    if (found) return found;
  }
  return null;
}

function iconUrl(appid, file) {
  return file ? `${ICON_BASE}/${appid}/${file}` : '';
}

/**
 * @param {string} html  page HTML
 * @param {number|string} appid
 * @returns {{language: string|undefined, achievements: object[]}}
 * @throws when the page has no schema data for this app
 */
function parseAchievementPage(html, appid) {
  const match = SSR_RE.exec(html || '');
  if (!match) {
    // Apps without stats get the classic community error page ("No stats are
    // available at this time."): an answer, not a failure.
    if (/class="error_ctn"/.test(html || '')) return { language: undefined, achievements: [], noStats: true };
    throw new Error('page has no valve-ssr-data block');
  }
  const data = findSchemaData(JSON.parse(match[1]), appid);
  if (!data) throw new Error(`no achievement schema for app ${appid} in page`);

  const groups = data.groups
    .filter((g) => !g.developeronly)
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const achievements = [];
  for (const group of groups) {
    for (const a of group.achievements || []) {
      if (a.archived) continue; // retired by the developer; no longer in the live schema
      achievements.push({
        name: a.api_name,
        default_value: 0,
        displayName: a.name || a.api_name,
        hidden: a.hidden ? 1 : 0,
        description: a.description || '',
        icon: iconUrl(appid, a.icon_achieved),
        icongray: iconUrl(appid, a.icon_unachieved || a.icon_achieved),
      });
    }
  }
  return { language: data.language, achievements };
}

/**
 * Fetch and parse the schema. Resolves to an array (possibly empty when the
 * game has no achievements); rejects on network or format errors so callers
 * can fall back to another source.
 */
async function fetchAchievements(appid, lang = 'english', { fetch = require('node-fetch'), timeout = 15000 } = {}) {
  const url = `https://steamcommunity.com/stats/${appid}/achievements/?l=${encodeURIComponent(lang)}`;
  const res = await fetch(url, {
    timeout,
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return parseAchievementPage(await res.text(), appid).achievements;
}

module.exports = { parseAchievementPage, fetchAchievements, findSchemaData };
