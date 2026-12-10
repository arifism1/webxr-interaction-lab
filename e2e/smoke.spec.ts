import { test, expect } from '@playwright/test';

test('built lab loads, renders frames and throws without page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('./');
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.waitForFunction(() => (window as any).__game?.frame > 10, null, { timeout: 30_000 });
  const f1 = await page.evaluate(() => (window as any).__game.frame);
  await page.waitForTimeout(500);
  const f2 = await page.evaluate(() => (window as any).__game.frame);
  expect(f2).toBeGreaterThan(f1);
  // A scripted benchmark throw exercises the sim, estimator, physics and traces in the page.
  await page.evaluate(() => (window as any).__game.scriptedThrow());
  await page.waitForTimeout(1500);
  const s = await page.evaluate(() => (window as any).__game.state);
  expect(s.throws).toBe(1);
  expect(errors).toEqual([]);
});

test('perf page produces a result', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('./?bench=perf&mode=instanced&seed=1&frames=20');
  await page.waitForFunction(() => (window as any).__perfResult, null, { timeout: 30_000 });
  const r = await page.evaluate(() => (window as any).__perfResult);
  expect(r.drawCallsMax).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('desktop fallback: look at the table, grab a prop, flick to throw', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./');
  await page.waitForFunction(() => (window as any).__game?.frame > 5);
  // Headless Chromium refuses pointer lock, which exercises the free-look fallback.
  await page.mouse.click(640, 400);
  for (let i = 1; i <= 20; i++) { await page.mouse.move(640 + 7 * i, 400 + 12.5 * i); await page.waitForTimeout(16); }
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.waitForTimeout(200);
  const held = await page.evaluate(() => (window as any).__game.state.lastThrow);
  expect(held).toBe('-');
  for (let i = 1; i <= 12; i++) { await page.mouse.move(790 - 10 * i, 650 - 40 * i); await page.waitForTimeout(40); }
  await page.mouse.up();
  await page.waitForTimeout(300);
  // The release went through the estimator (speed depends on headless frame pacing).
  const s = await page.evaluate(() => (window as any).__game.state);
  expect(s.lastThrow).toMatch(/m\/s \(quad-3\)/);
  expect(errors).toEqual([]);
});
