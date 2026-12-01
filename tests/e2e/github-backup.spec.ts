import { expect, test, type Page } from '@playwright/test';
import type { Run, Target } from '../../src/modules/backup/github-backup-api';
import { installWorkspaceStartupMock } from './workspace-startup-fixture';

const timestamp = '2026-11-22T10:00:00Z';
const sha = 'a'.repeat(40);
const path = '/projects/1/settings/backup';
const callback = '/integrations/github/callback';
const state = 'W'.repeat(43);
const project = {
  id: 1,
  title: 'Річний звіт',
  currentRevisionId: 8,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const user = {
  id: 1,
  name: 'Редактор',
  email: 'demo@example.test',
  emailVerified: true,
  hasPassword: true,
  createdAt: timestamp,
};
const installationId = '5000000001';
const repositoryId = '5000000000';
const integration = { configured: true, connected: true, login: 'example', installationId };
const baseTarget: Target = {
  projectId: 1,
  repositoryId,
  repositoryName: 'example/reports',
  branch: 'main',
  directory: 'typstoria-project-1',
  repositoryPrivate: false,
  includeContext: true,
  includeAnnotations: true,
  enabled: true,
  version: 1,
  lastCommitSha: null,
  lastSyncedRevisionNumber: 0,
};
const baseRun: Run = {
  id: 41,
  projectId: 1,
  revisionId: 8,
  revisionNumber: 3,
  targetVersion: 1,
  attempts: 1,
  repositoryName: 'example/reports',
  branch: 'main',
  includeContext: true,
  includeAnnotations: true,
  createdAt: timestamp,
  finishedAt: timestamp,
  status: 'conflict',
  commitSha: null,
  commitUrl: null,
  errorCode: 'REMOTE_DIVERGED',
};
async function login(page: Page) {
  await page.addInitScript(
    (profile) =>
      localStorage.setItem(
        'typstoria.session',
        JSON.stringify({
          user: profile,
          accessToken: '1.backup-test',
          tokenType: 'Bearer',
          expiresAt: '2099-01-01T00:00:00Z',
        }),
      ),
    user,
  );
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: user }));
  await page.route('**/api/projects/1', (route) => route.fulfill({ json: project }));
}

test('reviews public copy scope, retries a conflict, and disables backup', async ({
  page,
}, info) => {
  await login(page);
  await page.clock.install({ time: new Date(timestamp) });
  let target: typeof baseTarget | null = null;
  let run = baseRun;
  await page.route('**/api/integrations/github', (route) => route.fulfill({ json: integration }));
  await page.route('**/api/integrations/github/repositories?*', (route) => {
    const first = new URL(route.request().url()).searchParams.get('page') === '1';
    return route.fulfill({
      json: first
        ? {
            items: [
              { id: '5000000002', name: 'example/drafts', private: true, defaultBranch: 'trunk' },
            ],
            nextPage: 2,
          }
        : {
            items: [
              { id: repositoryId, name: 'example/reports', private: false, defaultBranch: 'main' },
            ],
            nextPage: null,
          },
    });
  });
  await page.route(
    `**/api/integrations/github/repositories/${repositoryId}/branches?*`,
    (route) => {
      const first = new URL(route.request().url()).searchParams.get('page') === '1';
      return route.fulfill({
        json: first
          ? { items: ['main', 'drafts'], nextPage: 2 }
          : { items: ['release'], nextPage: null },
      });
    },
  );
  await page.route('**/api/projects/1/backup/contents?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const includeContext = query.get('includeContext') === 'true';
    const includeAnnotations = query.get('includeAnnotations') === 'true';
    return route.fulfill({
      json: {
        revisionId: 8,
        includeContext,
        includeAnnotations,
        entrypoint: 'main.typ',
        files: ['main.typ', 'chapters/intro.typ'],
        materials: includeContext ? ['Дані.csv'] : [],
        annotationCount: includeAnnotations ? 2 : 0,
        sizeBytes: 900,
      },
    });
  });
  await page.route('**/api/projects/1/backup', (route) => {
    const method = route.request().method();
    if (method === 'PUT') {
      expect(route.request().postDataJSON()).toEqual({
        repositoryId,
        branch: 'main',
        existingBranch: true,
        includeContext: true,
        includeAnnotations: true,
        enabled: true,
        acknowledgePublicRepository: true,
      });
      target = baseTarget;
    }
    if (method === 'DELETE') {
      target = { ...baseTarget, enabled: false, lastCommitSha: sha, lastSyncedRevisionNumber: 3 };
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ body: JSON.stringify(target), contentType: 'application/json' });
  });
  await page.route('**/api/projects/1/backup/runs?*', (route) =>
    route.fulfill({ json: { items: [run], nextCursor: null } }),
  );
  await page.route('**/api/projects/1/backup/runs/41/retry', (route) => {
    run = { ...baseRun, status: 'queued', errorCode: null };
    return route.fulfill({ status: 202, json: run });
  });
  await page.goto(path);
  await expect(page.getByRole('link', { name: 'Керувати підключенням' })).toBeVisible();
  const repositorySearch = page.getByRole('combobox', { name: 'Репозиторій' });
  await repositorySearch.fill('missing');
  await expect(page.getByText('Репозиторіїв не знайдено.')).toBeVisible();
  await repositorySearch.fill('REPORT');
  const reports = page.getByRole('option', { name: 'example/reports · Публічний' });
  await expect(reports).toBeVisible();
  await expect(page.getByRole('option', { name: 'example/drafts' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('repository-search.png'), animations: 'disabled' });
  if (info.project.name === 'mobile') {
    await reports.tap();
  } else {
    await repositorySearch.press('ArrowDown');
    await repositorySearch.press('Enter');
  }
  await expect(repositorySearch).toHaveValue('example/reports');
  const branchSearch = page.getByRole('combobox', { name: 'Гілка' });
  await expect(branchSearch).toHaveValue('main');
  const branchOptions = page.getByRole('listbox', { name: 'Гілки' }).getByRole('option');
  await expect(branchOptions).toHaveCount(0);
  const branchHint = page.getByText('Папка копії: typstoria-project-1/');
  const hintPosition = () =>
    branchHint.evaluate((element) => element.getBoundingClientRect().top + scrollY);
  const initialHintPosition = await hintPosition();
  await branchSearch.fill('release');
  const release = page.getByRole('option', { name: 'release', exact: true });
  await expect(release).toBeVisible();
  expect(await hintPosition()).toBeCloseTo(initialHintPosition, 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('branch-search.png'), animations: 'disabled' });
  if (info.project.name === 'mobile') {
    await release.tap();
  } else {
    await branchSearch.press('ArrowDown');
    await branchSearch.press('ArrowDown');
    await branchSearch.press('Enter');
  }
  await expect(branchSearch).toHaveValue('release');
  await branchSearch.click();
  const createBranch = branchOptions.first();
  await expect(createBranch).toHaveAccessibleName('Створити гілку');
  if (info.project.name === 'mobile') {
    await createBranch.tap();
  } else {
    await branchSearch.press('ArrowDown');
    await branchSearch.press('Enter');
  }
  const newBranch = page.getByLabel('Нова гілка');
  await expect(newBranch).toHaveValue('project-1');
  await expect(newBranch).toBeFocused();
  await page.getByRole('button', { name: 'Вибрати наявну гілку', exact: true }).click();
  await branchSearch.fill('main');
  await page.getByRole('option', { name: 'main · Основна' }).click();
  await expect(page.getByText('Папка копії: typstoria-project-1/')).toBeVisible();
  await page.getByLabel('Контекст і матеріали').check();
  await page.getByLabel('Коментарі', { exact: true }).check();
  await page.getByText('Переглянути склад', { exact: false }).click();
  await expect(page.getByText('Дані.csv')).toBeVisible();
  await expect(page.getByText('Коментарі · 2')).toBeVisible();
  const enable = page.getByRole('button', { name: 'Увімкнути копіювання' });
  await expect(enable).toBeDisabled();
  await page.getByLabel('Підтверджую, що всі дані', { exact: false }).check();
  await expect(enable).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('configuration.png'), animations: 'disabled' });
  await enable.click();
  await expect(page.getByText('Гілка змінилася в GitHub.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Створити копію зараз' })).toBeDisabled();
  await page.getByRole('button', { name: 'Повторити', exact: true }).click();
  await expect(page.getByText('У черзі', { exact: true })).toBeVisible();
  target = { ...baseTarget, lastCommitSha: sha, lastSyncedRevisionNumber: 3 };
  run = { ...baseRun, status: 'succeeded', commitSha: sha, errorCode: null };
  await page.clock.runFor(5500);
  await expect(page.getByRole('link', { name: 'Відкрити коміт' })).toHaveAttribute(
    'href',
    'https://github.com/example/reports/commit/' + sha,
  );
  await page.screenshot({ path: info.outputPath('history.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Вимкнути', exact: true }).click();
  await expect(page.getByText('Вимкнено', { exact: true })).toBeVisible();
});

test('completes the two-step authorization in the same tab and scrubs callback parameters', async ({
  page,
  baseURL,
}) => {
  await login(page);
  const callbackURL = new URL(callback, baseURL).href;
  // WebKit cannot fulfill a routed navigation with a synthetic HTTP redirect.
  const navigateTo = (url: string) => ({
    contentType: 'text/html',
    body: `<script>location.replace(${JSON.stringify(url)})</script>`,
  });
  let connected = false;
  await page.route('**/api/integrations/github', (route) =>
    route.fulfill({
      json: connected
        ? integration
        : { configured: true, connected: false, login: null, installationId: null },
    }),
  );
  await page.route('**/api/integrations/github/install-url', (route) =>
    route.fulfill({
      json: {
        state,
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        installUrl: 'https://github.com/apps/typstoria/installations/new?state=' + state,
        authorizeUrl: 'https://github.com/login/oauth/authorize?client_id=test&state=' + state,
      },
    }),
  );
  await page.route('https://github.com/apps/**', (route) =>
    route.fulfill(
      navigateTo(callbackURL + '?installation_id=' + installationId + '&setup_action=install'),
    ),
  );
  await page.route('https://github.com/login/oauth/authorize?*', (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('state')).toBe(state);
    expect(url.searchParams.get('redirect_uri')).toBe(callbackURL);
    return route.fulfill(navigateTo(callbackURL + '?code=oauth-fixture&state=' + state));
  });
  await page.route('**/api/integrations/github/connect', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      code: 'oauth-fixture',
      state,
      installationId,
    });
    await expect(page).toHaveURL(callbackURL);
    connected = true;
    return route.fulfill({ json: integration });
  });
  await page.route('**/api/projects/1/backup', (route) =>
    route.fulfill({ body: 'null', contentType: 'application/json' }),
  );
  await page.route('**/api/projects/1/backup/contents?*', (route) =>
    route.fulfill({
      json: {
        revisionId: 8,
        includeContext: false,
        includeAnnotations: false,
        entrypoint: 'main.typ',
        files: ['main.typ'],
        materials: [],
        annotationCount: 0,
        sizeBytes: 400,
      },
    }),
  );
  await page.route('**/api/integrations/github/repositories?*', (route) =>
    route.fulfill({ json: { items: [], nextPage: null } }),
  );
  await page.goto(path);
  await page.getByRole('button', { name: 'Підключити GitHub' }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByText('GitHub · example')).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem('typstoria.github-connection')),
  ).toBeNull();
});

test('shows the backup entry in the editor only when GitHub is configured', async ({
  page,
}, info) => {
  await login(page);
  await installWorkspaceStartupMock(page, 8, 3);
  await page.route('**/api/projects/1/backup', (route) =>
    route.fulfill({ body: 'null', contentType: 'application/json' }),
  );
  let configured = false;
  await page.route('**/api/integrations/github', (route) =>
    route.fulfill({
      json: {
        configured,
        connected: false,
        login: null,
        installationId: null,
      },
    }),
  );
  await page.route('**/api/projects/1/state**', (route) =>
    route.fulfill({
      json: {
        project,
        revision: {
          id: 8,
          number: 3,
          parentRevisionId: null,
          createdAt: timestamp,
          manifestHash: 'a'.repeat(64),
          historySyncStatus: 'ready',
          commitSha: null,
        },
        mainFileId: 10,
        contextText: '',
        tree: [
          {
            fileId: 10,
            path: 'main.typ',
            contentKind: 'text',
            sizeBytes: 4,
            mediaType: 'text/plain',
            sha256: 'a'.repeat(64),
          },
        ],
      },
    }),
  );
  await page.route('**/api/projects/1/files/10?*', (route) =>
    route.fulfill({
      json: {
        fileId: 10,
        path: 'main.typ',
        contentKind: 'text',
        sizeBytes: 4,
        mediaType: 'text/plain',
        sha256: 'a'.repeat(64),
        revisionId: 8,
        content: '= Hi',
      },
    }),
  );
  const menu = page.getByRole('button', {
    name: info.project.name === 'mobile' ? 'Меню' : 'Проєкт',
    exact: true,
  });
  const backup = page.getByRole('menuitem', { name: 'Резервна копія в GitHub…' });
  await page.goto('/projects/1');
  await menu.click();
  await expect(backup).toHaveCount(0);
  configured = true;
  await page.reload();
  await menu.click();
  await expect(backup).toBeVisible();
  await backup.click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole('button', { name: 'Підключити GitHub' })).toBeVisible();
});

test('confirms disconnect before stopping GitHub backups', async ({ page }) => {
  await login(page);
  let disconnects = 0;
  await page.route('**/api/integrations/github', (route) => {
    if (route.request().method() === 'DELETE') {
      disconnects++;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: integration });
  });
  await page.route('**/api/access/oauth', (route) =>
    route.fulfill({ json: { enabled: false, url: null } }),
  );
  await page.goto('/settings/account');
  const account = page.getByRole('region', { name: 'GitHub', exact: true });
  await account.getByRole('button', { name: 'Від’єднати' }).click();
  const dialog = page.getByRole('dialog', { name: 'Від’єднати GitHub?' });
  await expect(
    dialog.getByText('Наявні коміти залишаться в GitHub.', { exact: false }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Скасувати' }).click();
  await expect(dialog).toBeHidden();
  expect(disconnects).toBe(0);
  await account.getByRole('button', { name: 'Від’єднати' }).click();
  await dialog.getByRole('button', { name: 'Від’єднати GitHub' }).click();
  await expect(account.getByRole('button', { name: 'Підключити GitHub' })).toBeVisible();
  expect(disconnects).toBe(1);
});
