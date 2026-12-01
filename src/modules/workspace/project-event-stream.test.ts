import { expect, it, vi } from 'vitest';
import { watchProjectChanges } from './project-event-stream';

it('handles split SSE frames and only refreshes on changes for this project', async () => {
  const cancel = vi.fn();
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of [
        ': connected\r\n\r\nevent: project.changed\r\ndata: {"projectId":2,"revisionId":3}\r\n\r\n',
        'id: replay:1\r\nevent: project.cha',
        'nged\r\ndata: {"projectId":1,\r\ndata: "revisionId":3,"reset":true}\r',
        '\n\r\n',
      ]) {
        controller.enqueue(encoder.encode(chunk));
      }
    },
    cancel,
  });
  const request = vi.fn(
    async () =>
      new Response(body, {
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      }),
  );
  const refresh = vi.fn(async () => true);

  await watchProjectChanges(request, 1, new AbortController().signal, Date.now() + 5000, refresh);

  expect(request).toHaveBeenCalledWith('/projects/1/events', {
    responseType: 'event-stream',
    signal: expect.any(AbortSignal),
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
});
