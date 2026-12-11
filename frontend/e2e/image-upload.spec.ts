import { expect, test } from '@playwright/test';
import { createPage, createWorkspace, editor, newVisitorContext, signUp, typeInEditor } from './helpers';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('an image goes to S3 through a presigned URL and shows up in the editor and on the public page', async ({ browser }) => {
  const owner = await signUp(browser, 'Illustrator');
  await createWorkspace(owner, 'Gallery');
  await createPage(owner, 'Pictures');
  await typeInEditor(owner.page, 'Look at this');

  await owner.page.locator('input[type="file"]').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: PNG });
  const image = editor(owner.page).locator('img');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('alt', 'pixel');
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(owner.page.getByText('Saved', { exact: true })).toBeVisible();

  await owner.page.getByRole('button', { name: 'Share' }).click();
  await owner.page.getByRole('button', { name: 'Publish', exact: true }).click();
  const slug = new URL(await owner.page.getByLabel('Public page URL').inputValue()).pathname.split('/p/')[1] as string;

  const visitor = await newVisitorContext(browser);
  const page = await visitor.newPage();
  await page.goto(`/p/${slug}`);
  const published = page.getByRole('img', { name: 'pixel' });
  await expect(published).toBeVisible();
  await expect.poll(() => published.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(1);

  await visitor.close();
  await owner.context.close();
});
