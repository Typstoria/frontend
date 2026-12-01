import type { RequestOptions } from '../../shared/api/client';
import { validId } from './workspace-api';

type Request = (path: string, options: Omit<RequestOptions, 'accessToken'>) => Promise<unknown>;

// Events are hints. The caller reads the canonical job and returns true when it is done.
export async function watchProjectChanges(
  request: Request,
  projectId: number,
  signal: AbortSignal,
  deadline: number,
  onChange: () => Promise<boolean>,
) {
  const connection = new AbortController();
  const streamSignal = AbortSignal.any([signal, connection.signal]);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  function renewTimeout() {
    clearTimeout(timeout);
    timeout = setTimeout(
      () => connection.abort(),
      Math.max(0, Math.min(25_000, deadline - Date.now())),
    );
  }
  renewTimeout();
  try {
    const response = await request(`/projects/${projectId}/events`, {
      responseType: 'event-stream',
      signal: streamSignal,
    });
    if (
      !(response instanceof Response) ||
      !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '') ||
      !response.body
    )
      return;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let event = '';
    let data = '';
    try {
      while (!streamSignal.aborted) {
        const { done, value } = await reader.read();
        if (done || streamSignal.aborted) return;
        renewTimeout();
        buffer += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('event:')) event = line.slice(6).trimStart();
          else if (line.startsWith('data:')) data += line.slice(5).trimStart() + '\n';
          else if (!line) {
            const current = event === 'project.changed' && isProjectHint(data, projectId);
            event = '';
            data = '';
            if (current && (await onChange())) return;
            if (streamSignal.aborted) return;
          }
          if (event.length + data.length > 8192) return;
        }
        if (buffer.length > 8192) return;
      }
    } finally {
      connection.abort();
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } finally {
    clearTimeout(timeout);
    connection.abort();
  }
}

function isProjectHint(data: string, projectId: number) {
  try {
    const message = JSON.parse(data) as { projectId?: unknown; revisionId?: unknown } | null;
    return message?.projectId === projectId && validId(message.revisionId);
  } catch {
    return false;
  }
}
