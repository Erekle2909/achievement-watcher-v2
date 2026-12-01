'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseAchievementPage, fetchAchievements } = require('./steamCommunitySchema.js');

// Fixtures are real steamcommunity.com/achievements/<appid> pages, trimmed to a
// few achievements per group, plus one synthetic archived entry.
const fixture = (appid) => fs.readFileSync(path.join(__dirname, 'fixtures', `steam-achievements-${appid}.html`), 'utf8');

test('parses API name, display name, description and icon URLs', () => {
  const { language, achievements } = parseAchievementPage(fixture(620), 620);
  assert.strictEqual(language, 'english');
  const first = achievements[0];
  assert.deepStrictEqual(first, {
    name: 'ACH.SURVIVE_CONTAINER_RIDE',
    default_value: 0,
    displayName: 'Wake Up Call',
    hidden: 0,
    description: 'Survive the manual override',
    icon: 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/620/SURVIVE_CONTAINER_RIDE.jpg',
    icongray: 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/620/SURVIVE_CONTAINER_RIDE_BW.jpg',
  });
});

test('flattens all groups in group order', () => {
  const { achievements } = parseAchievementPage(fixture(620), 620);
  assert.strictEqual(achievements.length, 4); // 2 single player + 2 co-op, archived one dropped
  assert.ok(achievements.every((a) => a.name && a.displayName));
});

test('drops archived achievements', () => {
  const { achievements } = parseAchievementPage(fixture(620), 620);
  assert.ok(!achievements.some((a) => a.name === 'ARCHIVED_TEST'));
});

test('keeps hidden achievements with their descriptions', () => {
  const { achievements } = parseAchievementPage(fixture(3812600), 3812600);
  const hidden = achievements.filter((a) => a.hidden === 1);
  assert.strictEqual(hidden.length, 1);
  assert.ok(hidden[0].description.length > 0);
});

test('an app without stats yields an empty list, not an error', () => {
  const parsed = parseAchievementPage(fixture('nostats'), 108600);
  assert.deepStrictEqual(parsed.achievements, []);
  assert.strictEqual(parsed.noStats, true);
});

test('rejects a page without schema data (e.g. a Cloudflare challenge)', () => {
  assert.throws(() => parseAchievementPage('<html><title>Just a moment...</title></html>', 620), /valve-ssr-data/);
});

test('rejects a page for a different app', () => {
  assert.throws(() => parseAchievementPage(fixture(620), 3812600), /no achievement schema for app 3812600/);
});

test('fetchAchievements requests the localized page and parses it', async () => {
  let requested;
  const fakeFetch = async (url) => {
    requested = url;
    return { ok: true, status: 200, text: async () => fixture(620) };
  };
  const list = await fetchAchievements(620, 'french', { fetch: fakeFetch });
  assert.strictEqual(requested, 'https://steamcommunity.com/stats/620/achievements/?l=french');
  assert.strictEqual(list.length, 4);
});

test('fetchAchievements rejects on HTTP errors so callers can fall back', async () => {
  const fakeFetch = async () => ({ ok: false, status: 503, text: async () => '' });
  await assert.rejects(fetchAchievements(620, 'english', { fetch: fakeFetch }), /HTTP 503/);
});
