import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export interface Actor {
  context: BrowserContext;
  page: Page;
  email: string;
  name: string;
}

let addressCounter = 0;

export function clientAddress(): string {
  addressCounter += 1;
  const seed = (process.pid * 97 + addressCounter * 7919 + Date.now()) % 65_000;
  return `198.18.${Math.floor(seed / 250)}.${(seed % 250) + 1}`;
}

export function newVisitorContext(browser: Browser, options: { javaScriptEnabled?: boolean } = {}): Promise<BrowserContext> {
  return browser.newContext({ ...options, extraHTTPHeaders: { 'x-forwarded-for': clientAddress() } });
}

export async function signUp(browser: Browser, name: string): Promise<Actor> {
  const context = await newVisitorContext(browser);
  const page = await context.newPage();
  const email = `${name.toLowerCase()}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@e2e.test`;
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/workspaces$/);
  return { context, page, email, name };
}

export async function createWorkspace(actor: Actor, name: string): Promise<string> {
  await actor.page.goto('/workspaces');
  await actor.page.getByLabel('New workspace name').fill(name);
  await actor.page.getByRole('button', { name: 'Create' }).click();
  await expect(actor.page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
  return actor.page.url().split('/w/')[1] as string;
}

export async function createPage(actor: Actor, title: string): Promise<string> {
  await actor.page.getByRole('button', { name: 'New page' }).click();
  await expect(actor.page).toHaveURL(/\/d\/[0-9a-f-]{36}$/);
  await expect(actor.page.getByText('Saved')).toBeVisible();
  const titleInput = actor.page.getByRole('textbox', { name: 'Page title' });
  await titleInput.fill(title);
  const documentId = actor.page.url().split('/d/')[1] as string;
  // The tree title is a server-side projection of the Yjs title, rebuilt by a debounced
  // background job. Wait until it lands, otherwise anyone who loads the tree right after
  // (e.g. an invited member) sees "Untitled" and the tree never refreshes on its own.
  await expect
    .poll(
      async () => {
        const response = await actor.page.request.get('/api/proxy/workspaces/' + workspaceIdOf(actor.page) + '/documents/tree');
        const nodes = (await response.json()) as Array<{ id: string; title: string }>;
        return nodes.find((node) => node.id === documentId)?.title;
      },
      { timeout: 30_000 },
    )
    .toBe(title);
  return documentId;
}

function workspaceIdOf(page: Page): string {
  return /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1] as string;
}

export function editor(page: Page) {
  return page.getByTestId('document-editor');
}

export async function typeInEditor(page: Page, text: string, delay = 0): Promise<void> {
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(text, { delay });
}

export function plainText(page: Page): Promise<string> {
  return editor(page).evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.collaboration-carets__caret').forEach((caret) => caret.remove());
    return copy.textContent ?? '';
  });
}

export function treeLink(page: Page, title: string) {
  return page.getByRole('tree', { name: 'Page tree' }).getByRole('link', { name: title, exact: true });
}

export async function invite(owner: Actor, workspaceId: string, member: Actor, role: 'Editor' | 'Viewer'): Promise<void> {
  await owner.page.goto(`/w/${workspaceId}/settings`);
  await owner.page.getByLabel('Email').fill(member.email);
  await owner.page.getByLabel('Role', { exact: true }).selectOption({ label: role });
  await owner.page.getByRole('button', { name: 'Send invite' }).click();
  await expect(owner.page.getByText(`Invitation sent to ${member.email}.`)).toBeVisible();

  await member.page.goto('/workspaces');
  await member.page.getByRole('button', { name: 'Accept' }).click();
  await expect(member.page).toHaveURL(new RegExp(`/w/${workspaceId}$`));
}
