import type { RouteLocationNormalized, Router } from 'vue-router';

export type ProjectAddress = { id: number; slug?: string | undefined };

declare module 'vue-router' {
  interface RouteMeta {
    projectRoute?: boolean;
    projectAddress?: ProjectAddress;
    projectLookupError?: string;
  }
}

export function isProjectSlug(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 80 &&
    /^(?![0-9]+$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

export function legacyProjectId(ref: string): number | undefined {
  const id = Number(ref);
  return /^[1-9][0-9]{0,9}$/.test(ref) && id <= 2147483647 ? id : undefined;
}

export function safeProjectPath(path: string): boolean {
  const match =
    /^\/projects\/([^/]+)(?:\/settings\/backup|\/history|\/proposals(?:\/([1-9][0-9]{0,9}))?)?$/.exec(
      path,
    );
  if (!match?.[1]) return false;
  return (
    (isProjectSlug(match[1]) || legacyProjectId(match[1]) !== undefined) &&
    (!match[2] || legacyProjectId(match[2]) !== undefined)
  );
}

export function projectPath(project: ProjectAddress): string {
  return `/projects/${project.slug ?? project.id}`;
}

let pendingAddress: { ownerId: number; project: ProjectAddress } | undefined;

export function takeProjectAddress(ref: string, ownerId: number): ProjectAddress | undefined {
  if (pendingAddress?.ownerId !== ownerId || pendingAddress.project.slug !== ref) return;
  const { project } = pendingAddress;
  pendingAddress = undefined;
  return project;
}

export function canonicalProjectLocation(
  route: Pick<RouteLocationNormalized, 'name' | 'params' | 'query' | 'hash'>,
  project: ProjectAddress,
  ownerId: number,
) {
  if (!route.name || !project.slug || route.params.projectRef === project.slug) return;
  pendingAddress = { ownerId, project };
  return {
    name: route.name,
    params: { ...route.params, projectRef: project.slug },
    query: route.query,
    hash: route.hash,
    replace: true,
  };
}

export function replaceProjectAddress(
  router: Router,
  route: RouteLocationNormalized,
  project: ProjectAddress,
  ownerId: number,
) {
  if (route.meta.projectAddress?.id !== project.id) return;
  const to = canonicalProjectLocation(route, project, ownerId);
  if (to) return router.replace(to);
}
