import { test, expect } from '@playwright/test';

const g = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).__game.state);

const skipTutorial = (page: import('@playwright/test').Page) => page.addInitScript(() => localStorage.setItem('knockdown-alley.tutorial.v1', '1'));

test('game: loading → title → round → results, with physics scoring and no page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await skipTutorial(page);
  await page.goto('./');
  await expect(page.locator('#app canvas')).toHaveCount(1);
  await page.waitForFunction(() => (window as any).__game?.state?.state === 'title', null, { timeout: 30_000 });
  const f1 = await page.evaluate(() => (window as any).__game.frame);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).__game.frame)).toBeGreaterThan(f1);
  await expect(page.locator('#title')).toBeVisible();
  await page.click('#b-play');
  expect((await g(page)).state).toBe('playing');
  await page.evaluate(() => (window as any).__game.skipCountdown());
  await page.waitForFunction(() => (window as any).__game.state.phase === 'playing');
  await page.waitForTimeout(400); // tray balls pop in
  expect(await page.evaluate(() => (window as any).__game.testThrow())).toBe(true);
  await page.waitForFunction(() => (window as any).__game.state.score > 0, null, { timeout: 15_000 });
  await page.evaluate(() => (window as any).__game.endRound());
  await expect(page.locator('#m-res')).toBeVisible();
  expect((await g(page)).state).toBe('results');
  expect(errors).toEqual([]);
});

test('desktop: hold to grab a ball, flick up and release to throw', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await skipTutorial(page);
  await page.goto('./');
  await page.waitForFunction(() => (window as any).__game?.state?.state === 'title', null, { timeout: 30_000 });
  await page.click('#b-play'); // headless refuses pointer lock: free-look fallback
  await page.evaluate(() => (window as any).__game.skipCountdown());
  await page.waitForTimeout(600);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.waitForTimeout(250);
  // A quick upward flick, one mouse event per rendered frame, released while still moving
  // (synthetic events: CDP mouse moves are too slow in headless to make a real flick).
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: -45 }));
    }
    window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: -45 }));
    await new Promise((r) => setTimeout(r, 8));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
  });
  await page.waitForTimeout(300);
  expect((await g(page)).throws).toBe(1);
  expect(errors).toEqual([]);
});

test('first Play runs the tutorial: grab, throw, hit, move, then the round starts', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('./');
  await page.waitForFunction(() => (window as any).__game?.state?.state === 'title', null, { timeout: 30_000 });
  await page.click('#b-play');
  expect((await g(page)).state).toBe('tutorial');
  await page.waitForTimeout(500);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.waitForTimeout(150);
  expect((await g(page)).tutorial).toBe('throw');
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) { await new Promise((r) => requestAnimationFrame(r)); window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: -45 })); }
    window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: -45 }));
    await new Promise((r) => setTimeout(r, 8));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
  });
  expect((await g(page)).tutorial).toBe('hit');
  await page.waitForTimeout(300);
  await page.evaluate(() => (window as any).__game.testThrow());
  await page.waitForFunction(() => (window as any).__game.state.tutorial === 'move', null, { timeout: 15_000 });
  await page.keyboard.press('Digit2');
  await page.waitForFunction(() => (window as any).__game.state.state === 'playing', null, { timeout: 10_000 });
  expect(errors).toEqual([]);
});

test('attract mode plays a scripted round with no menus', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('./?attract=1');
  await page.waitForFunction(() => (window as any).__game?.state?.throws > 0, null, { timeout: 30_000 });
  await expect(page.locator('#title')).toBeHidden();
  expect((await g(page)).state).toBe('playing');
  expect(errors).toEqual([]);
});

test('engineering lab and perf page still work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('./?lab');
  await page.waitForFunction(() => (window as any).__game?.frame > 10, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).__game.scriptedThrow());
  await page.goto('./?bench=perf&mode=instanced&seed=1&frames=20');
  await page.waitForFunction(() => (window as any).__perfResult, null, { timeout: 30_000 });
  const r = await page.evaluate(() => (window as any).__perfResult);
  expect(r.drawCallsMax).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
