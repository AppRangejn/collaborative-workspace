import { expect, test } from '@playwright/test';
import { createPage, createWorkspace, editor, invite, plainText, signUp, treeLink, typeInEditor } from './helpers';

test('workspace → page → invited Viewer cannot edit it through the UI or the API', async ({ browser }) => {
  const owner = await signUp(browser, 'Owner');
  const viewer = await signUp(browser, 'Viewer');

  const workspaceId = await createWorkspace(owner, 'Acme');
  const documentId = await createPage(owner, 'Roadmap');
  await typeInEditor(owner.page, 'Owner wrote this');
  await expect(owner.page.getByText('Saved')).toBeVisible();

  await invite(owner, workspaceId, viewer, 'Viewer');

  await treeLink(viewer.page, 'Roadmap').click();
  await expect(viewer.page).toHaveURL(new RegExp(`/d/${documentId}$`));
  await expect(viewer.page.getByTestId('access-level')).toHaveText('View only');
  await expect(editor(viewer.page)).toContainText('Owner wrote this');
  await expect(editor(viewer.page)).toHaveAttribute('contenteditable', 'false');
  await expect(viewer.page.getByRole('textbox', { name: 'Page title' })).toHaveAttribute('readonly', '');
  await expect(viewer.page.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0);
  await expect(viewer.page.getByRole('button', { name: 'Share' })).toHaveCount(0);
  await expect(viewer.page.getByRole('button', { name: 'New page' })).toHaveCount(0);

  await editor(viewer.page).click();
  await viewer.page.keyboard.type('viewer attempt');
  await expect.poll(() => plainText(viewer.page)).toBe('Owner wrote this');

  const patch = await viewer.page.request.patch(`/api/proxy/documents/${documentId}`, { data: { icon: '🔥' } });
  expect(patch.status()).toBe(403);
  expect((await patch.json()).code).toBe('FORBIDDEN');
  const create = await viewer.page.request.post(`/api/proxy/workspaces/${workspaceId}/documents`, { data: { title: 'x' } });
  expect(create.status()).toBe(403);
  const publish = await viewer.page.request.post(`/api/proxy/documents/${documentId}/publication`);
  expect(publish.status()).toBe(403);

  await owner.page.goto(`/w/${workspaceId}/d/${documentId}`);
  await expect(editor(owner.page)).toContainText('Owner wrote this');
  await expect(editor(owner.page)).not.toContainText('viewer attempt');

  await owner.context.close();
  await viewer.context.close();
});
