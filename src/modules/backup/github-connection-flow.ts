import { githubBackupApi, githubId, githubUrl, oauthState } from './github-backup-api';
import { safeProjectPath } from '../projects/project-navigation';

export const GITHUB_CALLBACK = '/integrations/github/callback';
const account = '/settings/account';
const key = 'typstoria.github-connection';

type Pending = {
  state: string;
  expiresAt: string;
  authorizeUrl: string;
  destination: string;
  installationId?: string;
};
let callback: URLSearchParams | undefined;

function destination(value: unknown): string {
  return typeof value === 'string' && value.endsWith('/settings/backup') && safeProjectPath(value)
    ? value
    : account;
}

export function captureGithubCallback() {
  if (location.pathname !== GITHUB_CALLBACK || (!location.search && !location.hash)) return;
  callback = new URLSearchParams(location.search);
  history.replaceState(history.state, '', GITHUB_CALLBACK);
}

export async function startGithubConnection(returnTo: string, signal: AbortSignal) {
  const start = await githubBackupApi.start(signal);
  signal.throwIfAborted();
  const pending: Pending = {
    state: start.state,
    expiresAt: start.expiresAt,
    authorizeUrl: start.authorizeUrl,
    destination: destination(returnTo),
  };
  sessionStorage.setItem(key, JSON.stringify(pending));
  location.assign(start.installUrl);
}

export async function finishGithubConnection(signal: AbortSignal) {
  const query = callback;
  callback = undefined;
  let returnTo = account;
  try {
    const pending: Pending = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    returnTo = destination(pending?.destination);
    if (
      !query ||
      !pending ||
      !oauthState(pending.state) ||
      !(Date.parse(pending.expiresAt) > Date.now()) ||
      query.has('error')
    )
      throw new Error();
    const state = query.get('state');
    const code = query.get('code');
    const incomingId = query.get('installation_id');
    if (['state', 'code', 'installation_id'].some((name) => query.getAll(name).length > 1))
      throw new Error();

    if (
      !code &&
      githubId(incomingId) &&
      (!state || state === pending.state) &&
      !pending.installationId
    ) {
      const authorize = githubUrl(pending.authorizeUrl, /^\/login\/oauth\/authorize$/);
      if (authorize.searchParams.get('state') !== pending.state) throw new Error();
      const redirect = new URL(GITHUB_CALLBACK, location.origin).href;
      const issuedRedirect = authorize.searchParams.get('redirect_uri');
      if (issuedRedirect && issuedRedirect !== redirect) throw new Error();
      authorize.searchParams.set('redirect_uri', redirect);
      sessionStorage.setItem(key, JSON.stringify({ ...pending, installationId: incomingId }));
      location.replace(authorize.href);
      return { status: 'redirecting' as const, returnTo };
    }
    const installationId = pending.installationId ?? incomingId;
    if (state !== pending.state || !code || code.length > 500 || !githubId(installationId))
      throw new Error();
    sessionStorage.removeItem(key);
    const connected = await githubBackupApi.connect({ code, state, installationId }, signal);
    if (!connected.connected) throw new Error();
    return { status: 'connected' as const, returnTo };
  } catch {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* Storage may be blocked. */
    }
    return { status: 'failed' as const, returnTo };
  }
}
