import { expect, test } from '@playwright/test';
import { createPage, createWorkspace, editor, invite, plainText, signUp, typeInEditor } from './helpers';

test('typing @ in a block comment mentions a member, who gets a notification', async ({ browser }) => {
  const owner = await signUp(browser, 'Owner');
  const reviewer = await signUp(browser, 'Reviewer');

  const workspaceId = await createWorkspace(owner, 'Mentions');
  await invite(owner, workspaceId, reviewer, 'Editor');

  await owner.page.goto(`/w/${workspaceId}`);
  const documentId = await createPage(owner, 'Launch plan');
  await typeInEditor(owner.page, 'Ship on Monday');
  await expect(owner.page.getByText('Saved')).toBeVisible();

  await owner.page.getByRole('button', { name: 'Comments' }).click();
  const composer = owner.page.getByRole('combobox', { name: 'Comment on the block under the cursor…' });
  await composer.click();
  await composer.pressSequentially('Please check @Rev');
  const suggestions = owner.page.getByRole('listbox', { name: 'Mention suggestions' });
  await expect(suggestions.getByRole('option', { name: '@Reviewer' })).toBeVisible();
  await composer.press('Enter');
  await expect(composer).toHaveValue('Please check @Reviewer ');
  await composer.pressSequentially('before launch');
  await expect(owner.page.getByText('Will notify 1 person')).toBeVisible();
  await owner.page.getByRole('button', { name: 'Send' }).first().click();

  await expect(owner.page.locator('li').filter({ hasText: 'before launch' }).getByText('@Reviewer', { exact: true })).toBeVisible();

  await expect
    .poll(
      async () => {
        await reviewer.page.goto('/notifications');
        return reviewer.page.getByText('Owner mentioned you in “Launch plan”').count();
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
  await reviewer.page.getByText('Owner mentioned you in “Launch plan”').click();
  await expect(reviewer.page).toHaveURL(new RegExp(`/d/${documentId}$`));

  await owner.context.close();
  await reviewer.context.close();
});

test('undo and redo in the editor step through the local user’s edits', async ({ browser }) => {
  const owner = await signUp(browser, 'Owner');
  await createWorkspace(owner, 'Undo');
  await createPage(owner, 'Draft');

  const undo = owner.page.getByRole('button', { name: 'Undo' });
  const redo = owner.page.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  await typeInEditor(owner.page, 'first');
  await expect.poll(() => plainText(owner.page)).toBe('first');
  await owner.page.waitForTimeout(800);
  await owner.page.keyboard.type(' second');
  await expect.poll(() => plainText(owner.page)).toBe('first second');

  await undo.click();
  await expect.poll(() => plainText(owner.page)).toBe('first');
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect.poll(() => plainText(owner.page)).toBe('first second');

  await owner.page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => plainText(owner.page)).toBe('first');
  await expect(editor(owner.page)).not.toContainText('second');

  await owner.context.close();
});
