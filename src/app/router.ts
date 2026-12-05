import { createRouter, createWebHistory } from 'vue-router';
import { nextTick } from 'vue';
import { SHARED_TEMPLATE_PATH, shareToken } from '../modules/templates/share-navigation';
import { captureGithubCallback, GITHUB_CALLBACK } from '../modules/backup/github-connection-flow';
import { identitySession } from '../modules/identity/identity-session';
import { ApiError } from '../shared/api/client';
import { createProjectsApi } from '../modules/projects/projects-api';
import {
  canonicalProjectLocation,
  isProjectSlug,
  legacyProjectId,
  takeProjectAddress,
} from '../modules/projects/project-navigation';
import {
  captureInitialChallenge,
  isMcpConsentPath,
  safeReturnTo,
} from '../modules/identity/email-challenge';

// Remove email credentials before Router observes the initial URL/history entry.
captureInitialChallenge();
captureGithubCallback();

const projectsApi = createProjectsApi(identitySession.request);

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', redirect: '/projects' },
    {
      path: '/projects',
      component: () => import('../modules/projects/ProjectsPage.vue'),
      meta: { title: 'Проєкти', requiresAuth: true },
    },
    {
      path: '/projects/:projectRef([a-z0-9-]+)/:workspaceView(history|proposals)?/:proposalId([1-9][0-9]{0,9})?',
      name: 'project-workspace',
      component: () => import('../modules/workspace/WorkspacePage.vue'),
      meta: { title: 'Редактор', requiresAuth: true, workspaceLayout: true, projectRoute: true },
    },
    {
      path: '/projects/:projectRef([a-z0-9-]+)/settings/backup',
      name: 'project-backup',
      component: () => import('../modules/backup/ProjectBackupPage.vue'),
      meta: { title: 'Резервна копія в GitHub', requiresAuth: true, projectRoute: true },
    },
    {
      path: GITHUB_CALLBACK,
      component: () => import('../modules/backup/GithubCallbackPage.vue'),
      meta: { title: 'Підключення GitHub' },
    },
    {
      path: '/templates',
      component: () => import('../modules/templates/TemplatesPage.vue'),
      meta: { title: 'Шаблони', requiresAuth: true },
    },
    {
      path: SHARED_TEMPLATE_PATH,
      component: () => import('../modules/templates/TemplatesPage.vue'),
      meta: { title: 'Спільний шаблон' },
    },
    {
      path: '/settings/account',
      component: () => import('../modules/identity/AccountPage.vue'),
      meta: { title: 'Обліковий запис', requiresAuth: true },
    },
    {
      path: '/preview/workspace',
      component: () => import('../modules/workspace/WorkspacePreviewPage.vue'),
      meta: { title: 'Макет редактора' },
    },
    {
      path: '/preview/review',
      component: () => import('../modules/review/ReviewPreviewPage.vue'),
      meta: { title: 'Макет ШІ-пропозиції' },
    },
    {
      path: '/auth/delete-account',
      component: () => import('../modules/identity/AccountDeletionPage.vue'),
      meta: { title: 'Видалення акаунта', authLayout: true },
    },
    {
      path: '/auth/:flow(login|register|verify-email|forgot-password|reset-password)',
      component: () => import('../modules/identity/AuthPage.vue'),
      meta: { title: 'Обліковий запис', authLayout: true },
    },
    {
      path: '/:pathMatch(.*)*',
      component: () => import('./NotFoundPage.vue'),
      meta: { title: 'Сторінку не знайдено' },
    },
  ],
  scrollBehavior: () => ({ top: 0 }),
});

let pendingShareFragment = '';

router.beforeEach(async (to, from) => {
  if (to.path === SHARED_TEMPLATE_PATH) {
    const fragment = pendingShareFragment;
    pendingShareFragment = '';
    if (!to.hash && fragment) return { path: to.path, hash: fragment, replace: true };
  } else if (
    to.meta.authLayout &&
    to.query.returnTo === SHARED_TEMPLATE_PATH &&
    from.path === SHARED_TEMPLATE_PATH &&
    shareToken(from.hash)
  ) {
    // Resume after sign-in without including the secret in the login URL or storing it on disk.
    pendingShareFragment = from.hash;
  } else if (!to.meta.authLayout) pendingShareFragment = '';
  if (to.params.proposalId && to.params.workspaceView !== 'proposals') return '/404';
  const authenticated = identitySession.isAuthenticated();
  if (to.meta.requiresAuth && !authenticated) {
    const returnTo = safeReturnTo(to.path);
    return { path: '/auth/login', query: returnTo === '/projects' ? {} : { returnTo } };
  }
  if (
    to.meta.authLayout &&
    ['login', 'register'].includes(String(to.params.flow)) &&
    authenticated
  ) {
    const returnTo = safeReturnTo(to.query.returnTo);
    if (isMcpConsentPath(returnTo)) {
      window.location.replace(returnTo);
      return false;
    }
    return returnTo;
  }
  if (!to.meta.projectRoute) return;
  const ref = String(to.params.projectRef);
  const id = legacyProjectId(ref);
  if (id !== undefined) {
    to.meta.projectAddress = { id };
    return;
  }
  if (!isProjectSlug(ref)) return '/404';
  const owner = identitySession.user.value;
  if (!owner) return false;
  if (ref === from.params.projectRef && from.meta.projectAddress) {
    to.meta.projectAddress = from.meta.projectAddress;
    return;
  }
  try {
    const project = takeProjectAddress(ref, owner.id) ?? (await projectsApi.getBySlug(ref));
    if (identitySession.user.value?.id !== owner.id) return false;
    const canonical = canonicalProjectLocation(to, project, owner.id);
    if (canonical) return canonical;
    to.meta.projectAddress = { id: project.id, slug: project.slug };
  } catch (error) {
    if (error instanceof ApiError && [403, 404].includes(error.status)) return '/404';
    if (!identitySession.isAuthenticated())
      return { path: '/auth/login', query: { returnTo: safeReturnTo(to.path) } };
    to.meta.projectLookupError = 'Перевірте з’єднання та спробуйте ще раз.';
  }
});

router.afterEach(async (to, from) => {
  const titles: Record<string, string> = {
    login: 'Вхід',
    register: 'Реєстрація',
    'verify-email': 'Підтвердження пошти',
    'reset-password': 'Новий пароль',
    'forgot-password': 'Відновлення доступу',
  };
  const title =
    to.params.workspaceView === 'history'
      ? 'Історія версій'
      : to.params.workspaceView === 'proposals'
        ? 'ШІ-пропозиції'
        : to.meta.title;
  document.title = `${titles[String(to.params.flow)] ?? String(title ?? 'Документи')} · Typstoria`;
  if (
    to.meta.workspaceLayout &&
    from.meta.workspaceLayout &&
    to.meta.projectAddress?.id === from.meta.projectAddress?.id &&
    (to.params.projectRef !== from.params.projectRef ||
      to.params.workspaceView !== from.params.workspaceView ||
      to.params.proposalId !== from.params.proposalId)
  )
    return;
  await nextTick();
  document.getElementById('main-content')?.focus({ preventScroll: true });
});
