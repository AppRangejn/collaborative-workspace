import { expect, test } from '@playwright/test';
import { createPage, createWorkspace, editor, invite, plainText, signUp, typeInEditor } from './helpers';

test('two people edit the same block at the same time and no change is lost', async ({ browser }) => {
  const alice = await signUp(browser, 'Alice');
  const bob = await signUp(browser, 'Bob');
  const workspaceId = await createWorkspace(alice, 'Team');
  await invite(alice, workspaceId, bob, 'Editor');

  await alice.page.goto(`/w/${workspaceId}`);
  const documentId = await createPage(alice, 'Meeting notes');
  await typeInEditor(alice.page, 'Agenda:');

  await bob.page.goto(`/w/${workspaceId}/d/${documentId}`);
  await expect(editor(bob.page)).toContainText('Agenda:');
  await expect(bob.page.getByRole('list', { name: 'People on this page' }).getByRole('listitem')).toHaveCount(2);
  await expect(alice.page.getByRole('list', { name: 'People on this page' }).getByRole('listitem')).toHaveCount(2);

  await Promise.all([
    typeInEditor(alice.page, ' alice-wrote-this-sentence', 40),
    typeInEditor(bob.page, ' bob-wrote-this-sentence', 40),
  ]);

  await expect.poll(async () => (await plainText(alice.page)) === (await plainText(bob.page))).toBe(true);
  const merged = await plainText(alice.page);
  expect(merged.startsWith('Agenda:')).toBe(true);
  expect(merged).toContain(' alice-wrote-this-sentence');
  expect(merged).toContain(' bob-wrote-this-sentence');
  expect(merged).toHaveLength('Agenda: alice-wrote-this-sentence bob-wrote-this-sentence'.length);

  await Promise.all([typeInEditor(alice.page, ' A1'), typeInEditor(bob.page, ' B1')]);
  await expect.poll(async () => (await plainText(alice.page)) === (await plainText(bob.page))).toBe(true);
  const burst = await plainText(bob.page);
  expect(burst).toHaveLength(merged.length + 6);
  expect(burst.split('A1').length - merged.split('A1').length).toBe(1);
  expect(burst.split('B1').length - merged.split('B1').length).toBe(1);

  await expect(alice.page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(bob.page.getByText('Saved', { exact: true })).toBeVisible();
  await bob.context.close();

  await expect
    .poll(
      async () => {
        await alice.page.reload();
        await expect(editor(alice.page)).toBeVisible();
        return plainText(alice.page);
      },
      { timeout: 20_000, intervals: [2000] },
    )
    .toBe(burst);
  await alice.context.close();
});
