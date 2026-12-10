import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
const user = {
  id: 1,
  name: 'Нестор',
  email: 'writer@example.com',
  emailVerified: true,
  hasPassword: true,
  createdAt: '2026-01-01T00:00:00Z',
};
const token = 'd'.repeat(43);
async function signIn(page: Page) {
  await page.goto('/auth/login');
  await page.getByLabel('Електронна пошта', { exact: true }).fill(user.email);
  await page.getByLabel('Пароль', { exact: true }).fill('original');
  await page.getByRole('button', { name: 'Увійти', exact: true }).click();
  await page.getByRole('link', { name: 'Обліковий запис', exact: true }).click();
  await expect(page.getByText('Підтверджено', { exact: true })).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  await page.route('https://accounts.google.com/gsi/client*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'window.google={accounts:{id:{initialize(){},renderButton(){},disableAutoSelect(){}}}};',
    }),
  );
  await page.route('**/api/projects?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({
      json: {
        user,
        accessToken: '1.account-test',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      },
    }),
  );
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: user }));
  await page.route('**/api/access/oauth', (route) =>
    route.fulfill({ json: { enabled: false, url: null } }),
  );
});

test('hides application settings when OAuth is unavailable', async ({ page }) => {
  const capability = page.waitForResponse((response) =>
    response.url().endsWith('/api/access/oauth'),
  );
  await signIn(page);
  await capability;
  await expect(page.getByRole('heading', { name: 'Підключення застосунків' })).toHaveCount(0);
});

test('copies the OAuth address and revokes a connection after confirmation', async ({
  page,
}, testInfo) => {
  const url = 'https://api.typstoria.example/mcp';
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (value: string) => {
          document.documentElement.dataset.copiedAddress = value;
          return Promise.resolve();
        },
      },
    });
  });
  await page.route('**/api/access/oauth', (route) =>
    route.fulfill({ json: { enabled: true, url } }),
  );
  let status = 'active';
  let connected = false;
  let revokeCalls = 0;
  await page.route('**/api/access/connections?*', (route) =>
    route.fulfill({
      json: {
        items: connected
          ? [
              {
                id: 41,
                name: 'Асистент редактора',
                clientId: 'oauth-public-client',
                scopes: ['documents:read', 'changes:propose', 'annotations:read'],
                projectIds: [7],
                projects: [{ id: 7, title: 'Курсова робота' }],
                status,
                createdAt: '2026-11-12T09:00:00Z',
                expiresAt: '2026-12-12T09:00:00Z',
                revokedAt: status === 'revoked' ? '2026-11-19T09:00:00Z' : null,
              },
            ]
          : [],
        nextCursor: null,
      },
    }),
  );
  await page.route('**/api/access/connections/41', (route) => {
    expect(route.request().method()).toBe('DELETE');
    expect(route.request().headers().authorization).toBe('Bearer 1.account-test');
    revokeCalls++;
    if (revokeCalls === 1) return route.fulfill({ status: 503, json: {} });
    status = 'revoked';
    return route.fulfill({ status: 204 });
  });
  await signIn(page);
  const heading = page.getByRole('heading', { name: 'Підключення застосунків' });
  await expect(heading).toBeVisible();
  await expect(page.getByText('Підключених застосунків поки немає.')).toBeVisible();
  connected = true;
  await page.getByRole('button', { name: 'Оновити', exact: true }).click();
  const connection = page.getByRole('article', { name: 'Асистент редактора' });
  await expect(connection).toContainText('Підключено');
  await connection.getByText('Переглянути дозволи', { exact: true }).click();
  await expect(connection.getByText('Курсова робота', { exact: true })).toBeVisible();
  await expect(connection.getByText('Створення пропозицій змін', { exact: true })).toBeVisible();
  await expect(connection.getByText('Перегляд анотацій', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Адреса для підключення')).toHaveValue(url);
  await page.getByRole('button', { name: 'Скопіювати адресу', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-copied-address', url);
  await page.screenshot({ path: testInfo.outputPath('oauth-connections.png'), fullPage: true });
  await page.getByRole('button', { name: 'Відкликати доступ · Асистент редактора' }).click();
  const dialog = page.getByRole('dialog', { name: 'Відкликати доступ до застосунку?' });
  await dialog.getByRole('button', { name: 'Скасувати', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(revokeCalls).toBe(0);
  await page.getByRole('button', { name: 'Відкликати доступ · Асистент редактора' }).click();
  await dialog.getByRole('button', { name: 'Відкликати доступ', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Не вдалося відкликати доступ');
  await dialog.getByRole('button', { name: 'Відкликати доступ', exact: true }).click();
  await expect(connection).toContainText('Відкликано');
  await expect(connection.getByRole('button', { name: /Відкликати доступ/ })).toHaveCount(0);
  expect(revokeCalls).toBe(2);
});

test('edits a name and prevents clearing, preserves input on failure, and leaves email read-only', async ({
  page,
}) => {
  let profile = { ...user } as Omit<typeof user, 'name'> & { name: string | null };
  let fail = true;
  await page.route('**/api/auth/me', (route) => {
    if (route.request().method() === 'PATCH') {
      expect(route.request().headers().authorization).toBe('Bearer 1.account-test');
      expect(Object.keys(route.request().postDataJSON())).toEqual(['name']);
      if (fail)
        return route.fulfill({
          status: 503,
          json: { error: { code: 'SERVICE_UNAVAILABLE', message: 'private' } },
        });
      profile = { ...profile, name: route.request().postDataJSON().name };
    }
    return route.fulfill({ json: profile });
  });
  await signIn(page);
  await page.getByRole('button', { name: 'Редагувати ім’я', exact: true }).click();
  await page.getByRole('textbox', { name: 'Ім’я', exact: true }).fill('  Оновлене ім’я 📝  ');
  await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ім’я', exact: true })).toHaveValue(
    '  Оновлене ім’я 📝  ',
  );
  await expect(page).toHaveURL(/settings\/account$/);
  fail = false;
  await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Оновлене ім’я 📝', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Редагувати ім’я', exact: true }).click();
  await page.getByRole('textbox', { name: 'Ім’я', exact: true }).fill('');
  await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('від 1 до 80');
  await page.getByRole('button', { name: 'Скасувати', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Оновлене ім’я 📝', { exact: true })).toBeVisible();
  await expect(page.getByText(user.email, { exact: true })).toBeVisible();
});

test('keeps the session for wrong current password or network failure and ends it after a successful change', async ({
  page,
}) => {
  let attempt = 0;
  await page.route('**/api/auth/change-password', (route) => {
    attempt++;
    expect(route.request().postDataJSON()).toEqual({
      currentPassword: 'oldpass',
      newPassword: ' newpass ',
    });
    if (attempt === 1)
      return route.fulfill({
        status: 400,
        json: { error: { code: 'CURRENT_PASSWORD_INVALID', message: 'private' } },
      });
    if (attempt === 2) return route.abort();
    return route.fulfill({ status: 204 });
  });
  await signIn(page);
  await page.getByRole('button', { name: 'Змінити пароль', exact: true }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByLabel('Поточний пароль', { exact: true }).fill('oldpass');
    await page.getByLabel('Новий пароль', { exact: true }).fill(' newpass ');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Змінити пароль', exact: true })
      .click();
    if (i < 2) {
      await expect(page.getByRole('alert')).toContainText(
        i === 0 ? 'Поточний пароль неправильний' : 'Не вдалося з’єднатися',
      );
      await expect(page).toHaveURL(/settings\/account$/);
      await expect(page.getByLabel('Поточний пароль', { exact: true })).toHaveValue('');
    }
  }
  await expect(page.getByRole('heading', { name: 'Увійти в Typstoria' })).toBeVisible();
  await expect(
    page.getByText('Пароль змінено. Увійдіть з новим паролем.', { exact: true }),
  ).toBeVisible();
});

test('hides password actions on passwordless accounts and requests deletion only explicitly', async ({
  page,
}) => {
  let requests = 0;
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { ...user, hasPassword: false } }),
  );
  await page.route('**/api/auth/request-account-deletion', (route) => {
    requests++;
    return route.fulfill({ status: 202, json: { message: 'Accepted' } });
  });
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Змінити пароль', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Видалити акаунт', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(user.email);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(requests).toBe(0);
  await page.getByRole('button', { name: 'Видалити акаунт', exact: true }).click();
  await page.getByRole('button', { name: 'Надіслати посилання', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Запит прийнято');
  await expect(page.getByRole('button', { name: 'Видалити акаунт', exact: true })).toBeDisabled();
  expect(requests).toBe(1);
});

test('scrubs the deletion token and requires a checkbox and explicit POST before deleting', async ({
  page,
}) => {
  let requests = 0;
  await page.route('**/api/auth/delete-account', (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({ token });
    return route.fulfill({ status: 204 });
  });
  await signIn(page);
  await page.goto(`/auth/delete-account#token=${token}`);
  await expect(page).toHaveURL(/auth\/delete-account$/);
  await expect(page.getByRole('button', { name: 'Видалити акаунт назавжди' })).toBeDisabled();
  expect(requests).toBe(0);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Видалити акаунт назавжди' }).click();
  await expect(page.getByRole('status')).toContainText('Акаунт і його проєкти видалено');
  expect(requests).toBe(1);
});

test('recovers an expired deletion link and keeps a network failure retryable', async ({
  page,
}) => {
  await page.goto('/auth/delete-account');
  await expect(page.getByRole('alert')).toContainText('Посилання недійсне');
  await page.route('**/api/auth/delete-account', (route) => route.abort());
  await page.goto(`/auth/delete-account#token=${token}`);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Видалити акаунт назавжди' }).click();
  await expect(page.getByRole('alert')).toContainText('Не вдалося з’єднатися');
  await page.route('**/api/auth/delete-account', (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: 'INVALID_OR_EXPIRED_TOKEN', message: 'private' } },
    }),
  );
  await page.getByRole('button', { name: 'Видалити акаунт назавжди' }).click();
  await expect(page.getByRole('alert')).toContainText('Посилання недійсне');
  await expect(page.getByRole('button', { name: 'Видалити акаунт назавжди' })).toHaveCount(0);
});

test('animates dialog entry and exit, restores focus, and respects reduced motion', async ({
  page,
}, testInfo) => {
  await signIn(page);
  const editName = page.getByRole('button', { name: 'Редагувати ім’я', exact: true });
  if (testInfo.project.use.hasTouch) await editName.tap();
  else await editName.click();
  await expect(page.locator('.modal-enter-active')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('name-dialog.png'), fullPage: true });
  await page.getByRole('button', { name: 'Скасувати', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editName).toBeFocused();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await editName.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(
    await page
      .getByRole('dialog')
      .evaluate((element) => getComputedStyle(element).transitionDuration),
  ).toBe('0s');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editName).toBeFocused();
});

test('switches themes across pages, reloads and tabs from the header', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/auth/login');

  const trigger = page.getByRole('button', { name: 'Тема інтерфейсу', exact: true });
  const choices = page.getByRole('group', { name: 'Тема інтерфейсу' });
  const root = page.locator('html');
  const body = page.locator('body');
  await expect(body).toHaveCSS('background-color', 'rgb(16, 25, 35)');
  await trigger.press('Enter');
  await expect(choices.getByRole('button', { name: 'Системна', pressed: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(choices).toHaveCount(0);
  await expect(trigger).toBeFocused();

  const otherTab = await page.context().newPage();
  await otherTab.emulateMedia({ colorScheme: 'light' });
  await otherTab.goto('/404');
  const otherBody = otherTab.locator('body');

  await trigger.click();
  await choices.getByRole('button', { name: 'Світла', exact: true }).click();
  await expect(root).toHaveCSS('color-scheme', 'light');
  await expect(body).toHaveCSS('background-color', 'rgb(243, 248, 251)');
  await expect(trigger).toBeFocused();
  await signIn(page);
  await expect(body).toHaveCSS('background-color', 'rgb(243, 248, 251)');

  await trigger.click();
  await choices.getByRole('button', { name: 'Темна', exact: true }).click();
  await expect(otherBody).toHaveCSS('background-color', 'rgb(16, 25, 35)');
  await page.getByRole('link', { name: 'Проєкти', exact: true }).click();
  await page.getByRole('button', { name: 'Новий проєкт' }).click();
  await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(22, 34, 48)');
  await page.getByRole('button', { name: 'Скасувати' }).click();
  await page.reload();
  await expect(root).toHaveCSS('color-scheme', 'dark');

  await trigger.click();
  await expect(choices.getByRole('button', { name: 'Темна', pressed: true })).toBeFocused();
  await choices.getByRole('button', { name: 'Системна', exact: true }).click();
  await expect(otherBody).toHaveCSS('background-color', 'rgb(243, 248, 251)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(body).toHaveCSS('background-color', 'rgb(243, 248, 251)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    'content',
    'rgb(243, 248, 251)',
  );
  await otherTab.close();
});
