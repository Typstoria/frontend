import type { Recovery } from './workspace-model';

const TAB_KEY = 'typstoria.draft-tab';
const DRAFT_LIFETIME = 24 * 60 * 60 * 1000;
type StoredDraft = {
  ownerId: number;
  projectId: number;
  expiresAt: number;
  recovery: Recovery;
};
let tabId: string | undefined;
let database: Promise<IDBDatabase> | undefined;

function draftTab() {
  if (tabId) return tabId;
  const navigation = performance.getEntriesByType('navigation')[0] as
    PerformanceNavigationTiming | undefined;
  // A newly opened tab can inherit sessionStorage from its opener.
  tabId =
    (navigation?.type !== 'navigate' && sessionStorage.getItem(TAB_KEY)) || crypto.randomUUID();
  sessionStorage.setItem(TAB_KEY, tabId);
  return tabId;
}

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('typstoria-workspace-drafts', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('drafts').createIndex('expiry', 'expiresAt');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });
  return database;
}

export async function readWorkspaceDraft(ownerId: number, projectId: number) {
  try {
    const key = draftTab();
    const db = await openDatabase();
    const store = db.transaction('drafts', 'readwrite').objectStore('drafts');
    const expired = store.index('expiry').openCursor(IDBKeyRange.upperBound(Date.now()));
    expired.onsuccess = () => {
      const cursor = expired.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    const request = store.get(key);
    return await new Promise<Recovery | undefined>((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const draft = request.result as StoredDraft | undefined;
        if (draft && draft.ownerId !== ownerId) store.delete(key);
        resolve(
          draft?.ownerId === ownerId &&
            draft.projectId === projectId &&
            draft.expiresAt > Date.now()
            ? draft.recovery
            : undefined,
        );
      };
    });
  } catch {
    return undefined;
  }
}

export async function writeWorkspaceDraft(
  ownerId: number,
  projectId: number,
  recovery: Recovery | null,
) {
  try {
    const key = draftTab();
    const db = await openDatabase();
    const transaction = db.transaction('drafts', 'readwrite');
    const store = transaction.objectStore('drafts');
    if (recovery) {
      const draft: StoredDraft = {
        ownerId,
        projectId,
        recovery,
        expiresAt: Date.now() + DRAFT_LIFETIME,
      };
      store.put(draft, key);
    } else {
      const request = store.get(key);
      request.onsuccess = () => {
        const draft = request.result as StoredDraft | undefined;
        if (draft?.ownerId === ownerId && draft.projectId === projectId) store.delete(key);
      };
    }
    return await new Promise<boolean>((resolve) => {
      transaction.oncomplete = () => resolve(true);
      transaction.onabort = () => resolve(false);
    });
  } catch {
    return false;
  }
}
