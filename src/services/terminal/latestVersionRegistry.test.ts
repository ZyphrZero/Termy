import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clearLatestVersionCache,
  fetchLatestVersion,
} from './latestVersionRegistry.ts';

function mockHttpsWindow(responseStatus: number, responseBody: string): { requestedUrls: string[] } {
  const requestedUrls: string[] = [];

  globalThis.window = {
    setTimeout: () => 0,
    require: (id: string) => {
      if (id !== 'https') {
        throw new Error(`Unexpected module request: ${id}`);
      }
      return {
        get(
          url: URL,
          _options: { headers?: Record<string, string> },
          callback: (response: {
            statusCode: number;
            headers: Record<string, string>;
            resume: () => void;
            on: (event: string, listener: (arg?: unknown) => void) => unknown;
          }) => void,
        ) {
          requestedUrls.push(url.toString());
          const listeners = new Map<string, Array<(arg?: unknown) => void>>();
          const response = {
            statusCode: responseStatus,
            headers: {},
            resume() {},
            on(event: string, listener: (arg?: unknown) => void) {
              const existing = listeners.get(event) ?? [];
              existing.push(listener);
              listeners.set(event, existing);
              return response;
            },
          };

          queueMicrotask(() => {
            callback(response);
            for (const listener of listeners.get('data') ?? []) {
              listener(responseBody);
            }
            for (const listener of listeners.get('end') ?? []) {
              listener();
            }
          });

          return {
            on() {
              return this;
            },
            destroy() {},
          };
        },
      };
    },
  } as unknown as Window & typeof globalThis;

  return { requestedUrls };
}

test('fetchLatestVersion parses the latest CLI version from the Antigravity releases feed', async (context) => {
  context.after(() => clearLatestVersionCache());
  clearLatestVersionCache();

  const { requestedUrls } = mockHttpsWindow(
    200,
    JSON.stringify({
      schemaVersion: 1,
      latest: {
        cli: {
          version: 'v1.6.6',
          date: '2026-12-30',
        },
      },
    }),
  );

  const first = await fetchLatestVersion({ kind: 'antigravity-release' });
  const second = await fetchLatestVersion({ kind: 'antigravity-release' });

  assert.deepEqual(first, { version: '1.6.6' });
  assert.deepEqual(second, { version: '1.6.6' });
  assert.deepEqual(requestedUrls, ['https://antigravity.google/api/releases.json']);
});

test('fetchLatestVersion reports an error when Antigravity releases payload omits latest.cli.version', async (context) => {
  context.after(() => clearLatestVersionCache());
  clearLatestVersionCache();

  mockHttpsWindow(200, JSON.stringify({ schemaVersion: 1, latest: {} }));

  const result = await fetchLatestVersion({ kind: 'antigravity-release' });

  assert.equal(result.version, null);
  assert.match(result.error ?? '', /latest\.cli\.version/);
});
