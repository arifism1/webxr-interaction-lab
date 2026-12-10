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
