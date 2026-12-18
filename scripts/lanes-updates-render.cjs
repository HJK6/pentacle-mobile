#!/usr/bin/env node
'use strict';
// Renders the eight lanes design originals from the lanes:updates_hours fixtures: 393x852 at 2x, the originals' clock
// (Thursday Dec 17 2026, 1:09 pm in Chicago), in the originals' walk order. Supplemental web renders, not native proof.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const output = path.resolve(process.env.PENTACLE_RENDER_OUTPUT || '');
const url = new URL('/pentacle/lanes', process.env.PENTACLE_RENDER_URL || 'http://127.0.0.1:8081');
assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use the admitted local screenshot server');
assert(process.env.PENTACLE_RENDER_OUTPUT && output !== root && !output.startsWith(root + path.sep), 'Render evidence must stay outside the repository');
fs.mkdirSync(output, { recursive: true });
const gid = n => `g_${n.toString(16).padStart(24, '0')}`;

(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.PENTACLE_RENDER_CHROME ? { executablePath: process.env.PENTACLE_RENDER_CHROME } : {}) });
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'America/Chicago' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-17T19:09:00Z') });
  // Screens under the top one stay mounted, so every locator is scoped to the top layer.
  const id = name => page.locator(`[data-testid="lanes-layer-top"] [data-testid="${name}"]:visible`).first();
  const tap = async name => { await id(name).scrollIntoViewIfNeeded(); await id(name).tap(); await page.waitForTimeout(500); };
  const shot = async name => { await page.waitForTimeout(600); await page.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' }); };
  const seed = async variant => {
    await page.goto(url.href);
    await page.waitForFunction(() => window.__pentacleHarness !== undefined, null, { timeout: 90000 });
    await page.evaluate(v => window.__pentacleHarness.seed('lanes', v), variant);
    await id('readable-home').waitFor({ timeout: 60000 });
    // The unrelated web voice-recording overlay covers the bottom of the page; native proof hides nothing.
    await page.addStyleTag({ content: '[data-testid="voice-recording-overlay"]{display:none!important}' });
    await page.waitForTimeout(500);
  };
  await seed('updates_hours');
  await shot('today');
  await id('readable-lanes-scroll').evaluate(node => { node.scrollTop = 292; }); await shot('lanes');
  await tap('lane-row-wl-pentacle'); await id('readable-lane').waitFor(); await shot('lane');
  await tap('updates-tile-wl-pentacle'); await id('updates-list-wl-pentacle').waitFor(); await shot('updates'); await tap('lanes-back');
  await tap(`goal-head-${gid(1)}`); await id('readable-goal').waitFor(); await shot('goal'); await tap('lanes-back');
  await tap(`goal-head-${gid(4)}`); await id('readable-goal').waitFor(); await shot('goals');
  await seed('updates_hours');
  await tap('updates-tile-all'); await id('updates-list-all').waitFor(); await shot('feed');
  await seed('updates_hours_quiet'); await shot('quiet');
  fs.writeFileSync(path.join(output, 'walk.json'), JSON.stringify({ errors, viewport: [393, 852], scale: 2, timezone: 'America/Chicago', time: '2026-12-17T19:09:00Z' }, null, 2));
  await browser.close();
  assert.deepEqual(errors, [], 'Rendered route emitted page errors');
})().catch(error => { console.error(error); process.exitCode = 1; });
