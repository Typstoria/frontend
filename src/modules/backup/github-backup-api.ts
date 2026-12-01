import { ApiError } from '../../shared/api/client';
import type { components } from '../../shared/api/schema';
import { identitySession } from '../identity/identity-session';

type Schema = components['schemas'];
export type Connection = Schema['GithubConnectionDto'];
export type Repository = Schema['GithubRepositoryDto'];
export type Contents = Schema['BackupContentsDto'];
export type Target = Schema['BackupTargetDto'];
export type Run = Schema['BackupRunDto'];
type Start = Schema['GithubStartDto'];
export type Scope = { includeContext: boolean; includeAnnotations: boolean };
export type Configuration = Scope & {
  repositoryId: string;
  branch: string;
  existingBranch?: boolean;
  acknowledgePublicRepository: boolean;
  enabled: boolean;
  expectedVersion?: number;
};

const request = identitySession.request;
const integration = '/integrations/github';
const backup = (id: number) => `/projects/${id}/backup`;
const invalid = () => new ApiError(200, 'INVALID_RESPONSE', 'Некоректна відповідь.', null);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object';
const int = (value: unknown, min = 1): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const nullableString = (value: unknown) => value === null || typeof value === 'string';
export const githubId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);
const repoName = (value: unknown) => typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value);
const sha = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const date = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
export const oauthState = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export function githubUrl(value: unknown, path: RegExp): URL {
  if (typeof value !== 'string') throw invalid();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  if (
    !url ||
    url.origin !== 'https://github.com' ||
    url.username ||
    url.password ||
    url.hash ||
    !path.test(url.pathname)
  )
    throw invalid();
  return url;
}

function connection(value: unknown): Connection {
  if (
    !record(value) ||
    typeof value.configured !== 'boolean' ||
    typeof value.connected !== 'boolean' ||
    !nullableString(value.login) ||
    !(value.installationId === null || githubId(value.installationId)) ||
    (value.connected && (!value.login || !value.installationId))
  )
    throw invalid();
  return value as Connection;
}

function target(value: unknown, id: number): Target {
  if (
    !record(value) ||
    value.projectId !== id ||
    !githubId(value.repositoryId) ||
    !repoName(value.repositoryName) ||
    typeof value.branch !== 'string' ||
    !value.branch ||
    (value.directory !== undefined && !nullableString(value.directory)) ||
    typeof value.repositoryPrivate !== 'boolean' ||
    typeof value.includeContext !== 'boolean' ||
    typeof value.includeAnnotations !== 'boolean' ||
    typeof value.enabled !== 'boolean' ||
    !int(value.version) ||
    !int(value.lastSyncedRevisionNumber, 0) ||
    !(value.lastCommitSha === null || sha(value.lastCommitSha))
  )
    throw invalid();
  return value as Target;
}

function run(value: unknown, id: number): Run {
  if (
    !record(value) ||
    value.projectId !== id ||
    !int(value.id) ||
    !int(value.revisionId) ||
    !int(value.revisionNumber) ||
    !int(value.targetVersion) ||
    !int(value.attempts, 0) ||
    !repoName(value.repositoryName) ||
    typeof value.branch !== 'string' ||
    typeof value.includeContext !== 'boolean' ||
    typeof value.includeAnnotations !== 'boolean' ||
    !['queued', 'running', 'succeeded', 'failed', 'conflict', 'cancelled'].includes(
      String(value.status),
    ) ||
    !date(value.createdAt) ||
    !(value.finishedAt === null || date(value.finishedAt)) ||
    !(value.commitSha === null || sha(value.commitSha)) ||
    !nullableString(value.errorCode)
  )
    throw invalid();
  return value as Run;
}

export function commitLink(repo: string, hash: string | null) {
  return repoName(repo) && sha(hash) ? `https://github.com/${repo}/commit/${hash}` : undefined;
}

export const githubBackupApi = {
  async connection(signal: AbortSignal) {
    return connection(await request(integration, { signal }));
  },
  async start(signal: AbortSignal): Promise<Start> {
    const value = await request(integration + '/install-url', { signal });
    if (!record(value) || !oauthState(value.state) || !date(value.expiresAt)) throw invalid();
    const install = githubUrl(value.installUrl, /^\/apps\/[\w-]+\/installations\/new$/);
    const authorize = githubUrl(value.authorizeUrl, /^\/login\/oauth\/authorize$/);
    if (
      install.searchParams.get('state') !== value.state ||
      authorize.searchParams.get('state') !== value.state
    )
      throw invalid();
    return value as Start;
  },
  async connect(body: Schema['ConnectGithubDto'], signal: AbortSignal) {
    return connection(await request(integration + '/connect', { method: 'POST', body, signal }));
  },
  disconnect(signal: AbortSignal) {
    return request(integration, { method: 'DELETE', signal });
  },
  async repositories(page: number, signal: AbortSignal) {
    const value = await request(integration + '/repositories', { query: { page }, signal });
    if (
      !record(value) ||
      !Array.isArray(value.items) ||
      !(value.nextPage === null || (value.nextPage === page + 1 && page < 10))
    )
      throw invalid();
    const items: Repository[] = value.items.map((item: unknown) => {
      if (
        !record(item) ||
        !githubId(item.id) ||
        !repoName(item.name) ||
        (item.defaultBranch !== undefined && typeof item.defaultBranch !== 'string') ||
        typeof item.private !== 'boolean'
      )
        throw invalid();
      return item as Repository;
    });
    return { items, nextPage: value.nextPage };
  },
  async branches(repositoryId: string, page: number, signal: AbortSignal) {
    const value = await request(integration + '/repositories/' + repositoryId + '/branches', {
      query: { page },
      signal,
    });
    if (
      !record(value) ||
      !strings(value.items) ||
      !(value.nextPage === null || (value.nextPage === page + 1 && page < 10))
    )
      throw invalid();
    return { items: value.items as string[], nextPage: value.nextPage };
  },
  async target(id: number, signal: AbortSignal) {
    const value = await request(backup(id), { signal });
    return value === null ? null : target(value, id);
  },
  async contents(id: number, scope: Scope, signal: AbortSignal): Promise<Contents> {
    const value = await request(backup(id) + '/contents', {
      signal,
      query: {
        includeContext: String(scope.includeContext),
        includeAnnotations: String(scope.includeAnnotations),
      },
    });
    if (
      !record(value) ||
      !int(value.revisionId) ||
      value.includeContext !== scope.includeContext ||
      value.includeAnnotations !== scope.includeAnnotations ||
      typeof value.entrypoint !== 'string' ||
      !strings(value.files) ||
      !strings(value.materials) ||
      !int(value.annotationCount, 0) ||
      !int(value.sizeBytes, 0)
    )
      throw invalid();
    return value as Contents;
  },
  async configure(id: number, body: Configuration, signal: AbortSignal) {
    return target(await request(backup(id), { method: 'PUT', body, signal }), id);
  },
  disable(id: number, signal: AbortSignal) {
    return request(backup(id), { method: 'DELETE', signal });
  },
  async runs(id: number, signal: AbortSignal, cursor?: number) {
    const value = await request(backup(id) + '/runs', {
      signal,
      query: { limit: 10, ...(cursor ? { cursor } : {}) },
    });
    if (
      !record(value) ||
      !Array.isArray(value.items) ||
      !(value.nextCursor === null || int(value.nextCursor))
    )
      throw invalid();
    return {
      items: value.items.map((item: unknown) => run(item, id)),
      nextCursor: value.nextCursor,
    };
  },
  async run(id: number, signal: AbortSignal, retry?: number) {
    return run(
      await request(backup(id) + (retry ? `/runs/${retry}/retry` : '/runs'), {
        method: 'POST',
        body: {},
        signal,
      }),
      id,
    );
  },
};

const errors: Record<string, string> = {
  INVALID_BACKUP_BRANCH: 'Введіть коректну назву гілки.',
  BACKUP_BRANCH_EXISTS: 'Така гілка вже існує в GitHub. Виберіть іншу назву.',
  BACKUP_BRANCH_MISSING: 'Гілка більше недоступна. Виберіть іншу.',
  BACKUP_DIRECTORY_EXISTS: 'У цій гілці вже є папка бекапу проєкту. Виберіть іншу гілку.',
  BACKUP_NEW_BRANCH_REQUIRED: 'Для нового складу копії виберіть іншу гілку.',
  BACKUP_TARGET_IN_USE: 'Ця гілка вже використовується для іншої копії.',
  PUBLIC_REPOSITORY_ACK_REQUIRED: 'Підтвердьте публікацію даних у відкритому репозиторії.',
  BACKUP_VERSION_CONFLICT: 'Налаштування вже змінились. Оновіть сторінку.',
  BACKUP_QUOTA: 'Черга заповнена. Повторіть спробу пізніше.',
  BACKUP_CONTENT_LIMIT: 'Обсяг копії перевищує допустимий ліміт.',
  BACKUP_WORKFLOW_PATH_FORBIDDEN: 'До копії не можна включати файли в папці .github.',
  BACKUP_DISABLED: 'Резервне копіювання вимкнено.',
  REMOTE_DIVERGED:
    'Гілка змінилася в GitHub. Відновіть її попередній стан або виберіть нову гілку.',
  GITHUB_AUTH_REVOKED: 'Доступ до GitHub відкликано. Підключіть GitHub знову.',
  GITHUB_REPOSITORY_EMPTY: 'Додайте перший коміт у репозиторій GitHub, потім повторіть спробу.',
  GITHUB_PERMISSION_DENIED: 'Перевірте права запису й доступ застосунку до репозиторію в GitHub.',
  GITHUB_RATE_LIMIT: 'GitHub тимчасово обмежив запити. Повторіть спробу пізніше.',
  GITHUB_NOT_CONNECTED: 'Підключіть GitHub, щоб продовжити.',
};

export function backupError(
  error: unknown,
  fallback = 'Не вдалося виконати дію. Спробуйте ще раз.',
) {
  const code = error instanceof ApiError ? error.code : error;
  return typeof code === 'string' && Object.hasOwn(errors, code)
    ? (errors[code] ?? fallback)
    : fallback;
}
