test.use({ launchOptions: { executablePath: '/tmp/chromium', args: ['--no-sandbox'] } });
import { expect, test, type Page } from '@playwright/test';
import { desktopFixture, nativeCalls } from './desktop-413-fixture';

// Сценарии второй панели: корень «Cloudgram», выбор папки слева, перенос между
// панелями и загрузка файла, брошенного из проводника в нужную панель.
async function open(page: Page) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    if (!localStorage.getItem('cg-test-init')) {
      localStorage.setItem('cg-test-init', '1');
      localStorage.setItem('cg-second-pane-folder-v1', 'null');
    }
  });
  await desktopFixture(page, { nativeDrag: true, settings: { uploadProtectionPreference: 'standard' } });
  await page.goto('/');
  await expect(page.locator('[data-cg-pane="b"]')).toBeVisible({ timeout: 30_000 });
}

const paneA = (page: Page) => page.locator('[data-cg-pane="a"]');
const paneB = (page: Page) => page.locator('[data-cg-pane="b"]');

test('Cloudgram in the second pane path lists every folder', async ({ page }) => {
  await open(page);
  await expect(paneB(page).getByText('Holiday saved photo.jpg')).toBeVisible({ timeout: 30_000 });
  await paneB(page).getByRole('button', { name: /Cloudgram/ }).first().click();
  await expect(paneB(page).getByRole('group', { name: 'Photos' })).toBeVisible();
  await paneB(page).getByRole('group', { name: 'Photos' }).dblclick();
  await expect(paneB(page).getByText('Holiday folder photo.jpg')).toBeVisible();
});

test('a folder picked on the left opens in the active pane', async ({ page }) => {
  await open(page);
  await expect(paneB(page).getByText('Holiday saved photo.jpg')).toBeVisible({ timeout: 30_000 });
  await paneB(page).click({ position: { x: 200, y: 400 } });
  await page.locator('.cg-sidebar-slot, aside').getByText('Photos', { exact: true }).first().click();
  await expect(paneB(page).getByText('Holiday folder photo.jpg')).toBeVisible();
});

test('files move between panes by dragging in both directions', async ({ page }) => {
  await open(page);
  await expect(paneB(page).getByText('Holiday saved photo.jpg')).toBeVisible({ timeout: 30_000 });
  await paneA(page).click({ position: { x: 200, y: 500 } });
  await page.locator('aside, .cg-sidebar-slot').getByText('Photos', { exact: true }).first().click();
  const fromB = paneB(page).getByRole('group', { name: 'Holiday saved photo.jpg' });
  await expect(fromB).toBeVisible({ timeout: 30_000 });
  const fromA = paneA(page).getByRole('group', { name: 'Holiday folder photo.jpg' });
  await expect(fromA).toBeVisible();

  const drag = async (source: ReturnType<Page['locator']>, target: ReturnType<Page['locator']>) => {
    const s = (await source.boundingBox())!;
    const t = (await target.boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width / 2 + 20, s.y + s.height / 2, { steps: 4 });
    await page.mouse.move(t.x + t.width - 60, t.y + t.height - 80, { steps: 12 });
    await page.mouse.up();
  };
  await drag(fromB, paneA(page));
  await expect.poll(async () => (await nativeCalls(page, 'cmd_move_files')).map((c: any) => [c.args.sourceFolderId, c.args.targetFolderId]))
    .toContainEqual([null, 9]);
  await drag(fromA, paneB(page));
  await expect.poll(async () => (await nativeCalls(page, 'cmd_move_files')).map((c: any) => [c.args.sourceFolderId, c.args.targetFolderId]))
    .toContainEqual([9, null]);
});

test('tiles drag between panes', async ({ page }) => {
  await open(page);
  await expect(paneB(page).getByText('Holiday saved photo.jpg')).toBeVisible({ timeout: 30_000 });
  await paneA(page).click({ position: { x: 200, y: 500 } });
  await page.locator('aside, .cg-sidebar-slot').getByText('Photos', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Tiles', exact: true }).first().click();
  const fromB = paneB(page).getByRole('group', { name: 'Holiday saved photo.jpg' });
  await expect(fromB).toBeVisible({ timeout: 30_000 });
  const fromA = paneA(page).getByRole('group', { name: 'Holiday folder photo.jpg' });
  await expect(fromA).toBeVisible();

  const drag = async (source: ReturnType<Page['locator']>, target: ReturnType<Page['locator']>) => {
    const s = (await source.boundingBox())!;
    const t = (await target.boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width / 2 + 20, s.y + s.height / 2, { steps: 4 });
    await page.mouse.move(t.x + t.width - 60, t.y + t.height - 80, { steps: 12 });
    await page.mouse.up();
  };
  await drag(fromB, paneA(page));
  await expect.poll(async () => (await nativeCalls(page, 'cmd_move_files')).map((c: any) => [c.args.sourceFolderId, c.args.targetFolderId]))
    .toContainEqual([null, 9]);
  await drag(fromA, paneB(page));
  await expect.poll(async () => (await nativeCalls(page, 'cmd_move_files')).map((c: any) => [c.args.sourceFolderId, c.args.targetFolderId]))
    .toContainEqual([9, null]);
});

test('a file dropped from Explorer onto the second pane uploads there without an archive', async ({ page }) => {
  await open(page);
  await expect(paneB(page).getByText('Holiday saved photo.jpg')).toBeVisible({ timeout: 30_000 });
  const box = (await paneB(page).boundingBox())!;
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  await page.evaluate(({ x, y }) => (window as any).__desktopTest.emit('tauri://drag-drop', { paths: ['/fixtures/icon.png'], position: { x, y } }),
    { x: (box.x + box.width / 2) * ratio, y: (box.y + box.height / 2) * ratio });
  await expect.poll(async () => (await nativeCalls(page, 'cmd_transfer_enqueue_many')).flatMap((c: any) => c.args.requests.map((r: any) => [r.path, r.folderId])))
    .toContainEqual(['/fixtures/icon.png', null]);
  expect(await nativeCalls(page, 'cmd_archive_for_upload')).toHaveLength(0);

  const a = (await paneA(page).boundingBox())!;
  await page.evaluate(({ x, y }) => (window as any).__desktopTest.emit('tauri://drag-drop', { paths: ['/fixtures/Album'], position: { x, y } }),
    { x: (a.x + a.width / 2) * ratio, y: (a.y + a.height / 2) * ratio });
  await expect.poll(async () => (await nativeCalls(page, 'cmd_archive_for_upload')).length).toBe(1);
});
