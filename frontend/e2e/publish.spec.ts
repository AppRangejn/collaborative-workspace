import { expect, test } from '@playwright/test';
import { createPage, createWorkspace, newVisitorContext, signUp, typeInEditor } from './helpers';

test('publish → the public page is server rendered and shows fresh content after edits', async ({ browser }) => {
  const owner = await signUp(browser, 'Publisher');
  await createWorkspace(owner, 'Blog');
  await createPage(owner, 'Release notes');
  await typeInEditor(owner.page, 'First version');

  await owner.page.getByRole('button', { name: 'Share' }).click();
  await owner.page.getByRole('button', { name: 'Publish', exact: true }).click();
  const url = await owner.page.getByLabel('Public page URL').inputValue();
  const slug = new URL(url).pathname.split('/p/')[1] as string;
  expect(slug).toMatch(/^release-notes-[0-9a-f]{6}$/);

  const visitor = await newVisitorContext(browser, { javaScriptEnabled: false });
  const page = await visitor.newPage();
  const first = await page.goto(`/p/${slug}`);
  expect(first?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Release notes' })).toBeVisible();
  await expect(page.getByText('First version')).toBeVisible();
  await expect(page).toHaveTitle(/Release notes/);
  expect(await page.locator('meta[property="og:title"]').getAttribute('content')).toBe('Release notes');

  await owner.page.getByRole('button', { name: 'Close share' }).click();
  await typeInEditor(owner.page, ' and the second version');

  await expect
    .poll(
      async () => {
        await page.goto(`/p/${slug}`);
        return page.getByText('First version and the second version').count();
      },
      { timeout: 30_000, intervals: [1000] },
    )
    .toBe(1);

  await owner.page.getByRole('button', { name: 'Share' }).click();
  await owner.page.getByRole('button', { name: 'Unpublish' }).click();
  await expect(owner.page.getByText('The page is no longer public.')).toBeVisible();
  const reader = await newVisitorContext(browser);
  const readerPage = await reader.newPage();
  await expect
    .poll(
      async () => {
        const response = await readerPage.goto(`/p/${slug}`);
        return response?.status();
      },
      { timeout: 15_000, intervals: [1000] },
    )
    .toBe(404);
  await expect(readerPage.getByRole('heading', { name: 'This page is not published' })).toBeVisible();
  await expect(readerPage.getByText('First version')).toHaveCount(0);
  await reader.close();

  await visitor.close();
  await owner.context.close();
});
