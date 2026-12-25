import { test, expect, readState } from './fixtures.mjs';

test('kata logging records order and keeps the latest grade after reload', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-05T19:00:00Z'));
  await page.goto('/');
  await page.locator('[data-tab="recall"]').click();
  await page.locator('[data-knew]').click();
  await page.locator('[data-kq]').fill('QA recall');
  await page.locator('[data-kkind]').selectOption('concept');
  await page.locator('[data-ka]').fill('Synthetic answer');
  await page.locator('[data-ksubmit]').click();
  const kid = (await readState(page)).katas[0].id;
  for (const [result, byte] of [['blank', 255], ['instant', 0]]) {
    await page.evaluate(value => { crypto.getRandomValues = bytes => bytes.fill(value); }, byte);
    await page.locator(`[data-ktoggle="${kid}"]`).click();
    await page.locator(`[data-kres="${kid}|${result}"]`).click();
  }
  const logged = (await readState(page)).klog;
  expect(logged.map(a => a.i)).toEqual(['ffffffffffff', '000000000000']);
  expect(logged[0].t).toBe(Date.parse('2026-09-05T19:00:00Z'));
  expect(logged[1].t).toBe(logged[0].t + 1);
  await page.reload();
  expect((await readState(page)).klog).toEqual(logged);
  expect(await page.evaluate(id => kstate(kataById(id)), kid))
    .toMatchObject({ interval: 2, due: '2026-09-07', last: { r: 'instant' } });
});

test('transfer logging timestamps both new attempts without rewriting legacy history', async ({ page }) => {
  const legacy = [
    { pid: 1, d: '2026-06-01', r: 'cold' },
    { i: 'legacy-id', pid: 1, d: '2026-06-08', r: 'cold' },
    { pid: 1, d: '2026-06-26', r: 'cold' },
  ];
  await page.clock.setFixedTime(new Date('2026-09-05T19:00:00Z'));
  await page.goto('/');
  await page.evaluate(log => localStorage.setItem('ncsr-v1', JSON.stringify({ log })), legacy);
  await page.reload();
  const transfer = page.locator('[data-xopen^="1|"]');
  const sibling = Number((await transfer.getAttribute('data-xopen')).split('|')[1]);
  await transfer.click();
  const form = page.locator(`[data-form="${sibling}"]`);
  await expect(form.locator('[data-xfer]')).toBeChecked();
  await form.locator('[data-res="cold"]').click();
  await form.locator('[data-save]').click();
  const logged = (await readState(page)).log;
  expect(logged.slice(0, 3)).toEqual(legacy);
  const [direct, credited] = logged.slice(3);
  expect(direct).toMatchObject({ pid: sibling, t: Date.parse('2026-09-05T19:00:00Z'), r: 'cold' });
  expect(credited).toMatchObject({ pid: 1, t: direct.t + 1, r: 'cold' });
  expect(direct.i).toMatch(/^[a-f0-9]{12}$/);
  expect(credited.i).toMatch(/^[a-f0-9]{12}$/);
  expect(credited.i).not.toBe(direct.i);
  await page.reload();
  expect((await readState(page)).log).toEqual(logged);
  expect(await page.evaluate(() => pstate({ id: 1 })))
    .toMatchObject({ n: 4, interval: 120, due: '2027-01-03', last: credited });
});

test('unsorted histories and a clock rollback respect observed grades in both logs', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-05T19:00:00Z'));
  await page.goto('/');
  const observed = Date.parse('2026-09-05T19:01:00Z');
  await page.evaluate(t => {
    const d = todayStr();
    const log = [{ pid: 1, d, i: 'a', t: t - 1, r: 'cold' }, { pid: 1, d, i: 'z', t: t - 2, r: 'video' }];
    const klog = [{ kid: 5, d, i: 'b', t, r: 'instant' }, { kid: 5, d, i: 'y', t: t - 1, r: 'blank' }];
    localStorage.setItem('ncsr-v1', JSON.stringify({ log, klog }));
  }, observed);
  await page.reload();
  expect(await page.evaluate(() => [
    pstate({ id: 1 }).due, kstate({ id: 5, kind: 'repo' }).due, nextAttemptTime(),
  ])).toEqual(['2026-09-12', '2026-09-12', observed + 1]);
});

test('a clock at the epoch still advances past missing or invalid times', async ({ page }) => {
  await page.clock.setFixedTime(new Date(0));
  await page.goto('/');
  expect(await page.evaluate(() => {
    const first = nextAttemptTime();
    const entry = { pid: 1, d: todayStr(), r: 'cold' };
    state = migrate({ log: [entry] });
    const untimed = nextAttemptTime();
    state = migrate({ log: [{ ...entry, t: Number.MAX_SAFE_INTEGER }] });
    return [first, untimed, nextAttemptTime()];
  })).toEqual([1, 2, 2]);
});
