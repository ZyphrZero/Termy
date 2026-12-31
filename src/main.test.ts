import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareVersions, clearCommandVersionCache, probeCommandVersion, type CommandVersionResult } from './services/terminal/commandVersionProbe.ts';
import { getPathEnvKey } from './services/terminal/envHelpers.ts';
import { buildAiLauncherStatusSnapshot, type AiLauncherStatusSnapshot } from './services/terminal/aiLauncherStatus.ts';
import type { AiLauncherCatalogEntry } from './services/terminal/aiLauncherCatalog';
import { getInstallCommandForPlatform } from './services/terminal/aiLauncherCatalog.ts';
import { buildNpmPackageInstallCommand, getNodeRuntimeRecommendation, getNodeDownloadUrl } from './services/terminal/nodeRuntime.ts';
import type { LauncherInstallModalOptions } from './ui/terminal/launcherInstallModal';
import type { ShellEvent } from './services/server/types';

class ShellEvents {
  readonly listeners = new Set<(event: ShellEvent) => void>();
  readonly promptListeners = new Set<() => void>();
  readonly written: string[] = [];
  title = '';
  focused = false;
  alive = true;
  isAlive(): boolean { return this.alive; }
  setTitle(title: string): void { this.title = title; }
  write(data: string): void { this.written.push(data); }
  focus(): void { this.focused = true; }
  onShellEvent(listener: (event: ShellEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  onPromptDetected(listener: () => void): () => void {
    this.promptListeners.add(listener);
    return () => { this.promptListeners.delete(listener); };
  }
  complete(exitCode = 0): void {
    for (const listener of this.listeners) listener({ type: 'command_end', source: 'osc133', exitCode });
  }
  prompt(): void {
    for (const listener of this.promptListeners) listener();
  }
}

class Element {
  className = '';
  textContent = '';
  readonly dataset: Record<string, string> = {};
  readonly children: Element[] = [];
  readonly toggles = new Map<string, boolean>();
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (event: { stopPropagation(): void }) => void>();
  readonly classList = {
    add: () => {}, remove: () => {},
    toggle: (name: string, force: boolean) => this.toggles.set(name, force),
  };
  tooltip = '';
  appendChild(child: Element): void { this.children.push(child); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  addEventListener(name: string, listener: (event: { stopPropagation(): void }) => void): void { this.listeners.set(name, listener); }
  remove(): void {}
  querySelectorAll(): Element[] {
    return this.children.flatMap((child) => [...(child.dataset.scriptId ? [child] : []), ...child.querySelectorAll()]);
  }
}

type Plugin = {
  refreshAiLauncherSnapshot(entry: AiLauncherCatalogEntry): Promise<AiLauncherStatusSnapshot | null>;
  refreshAiLauncherAvailability(): Promise<void>;
  probeLauncher(command: string): Promise<{ pathAvailable: 'ready'; localVersion: CommandVersionResult }>;
  runLauncherCommand(script: { id: string; name: string; actions: [] }, entry: AiLauncherCatalogEntry, command: string, intent: 'upgrade' | 'install'): Promise<void>;
  startUpgradeWatchdog(entry: AiLauncherCatalogEntry, before: AiLauncherStatusSnapshot | null, intent: 'upgrade' | 'install', terminal: ShellEvents, displayName?: string): void;
  stopUpgradeWatchdog(id: string): void;
  handleTerminalLauncherActivity(kind: 'command-submitted' | 'command-settled'): void;
  handleExternalLauncherActivity(): void;
  togglePresetScriptsMenu(event: { clientX: number; clientY: number }): void;
  showPresetScriptsMenuAtPoint(x: number, y: number): void;
  getLeafForNewTerminal(): { view?: unknown; updateHeader?: () => void };
  activateTerminalView(leaf?: { view?: unknown }): Promise<void>;
  getActiveTerminalView(): unknown;
  focusTerminalView(view: unknown, terminal: ShellEvents): void;
  getAiLauncherSnapshot(id: string): AiLauncherStatusSnapshot | undefined;
  setAiLauncherSnapshot(id: string, snapshot: AiLauncherStatusSnapshot): void;
  onAiLauncherSnapshotsChanged(listener: (id: string, snapshot: AiLauncherStatusSnapshot) => void): () => void;
  createAiLauncherMenuItem(script: { id: string; name: string; actions: [] }, entry: AiLauncherCatalogEntry): Element;
  mountPresetScriptsMenu(menu: Element): void;
  closePresetScriptsMenu(): void;
  openAiLauncherInstallModalForPreset(script: { id: string; name: string; actions: [] }): boolean;
  resolveLauncherInstallPlan(entry: AiLauncherCatalogEntry, snapshot: AiLauncherStatusSnapshot): { command: string | null; kind: 'launcher' | 'node-missing' };
  _aiLauncherSnapshotListeners: Set<unknown>;
  settings: { checkAiLauncherUpdates: boolean };
};

const source = (async () => {
  const entry = fileURLToPath(new URL('./main.ts', import.meta.url));
  const result = await build({
    entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'plugin-boundaries', setup(builder) {
      builder.onResolve({ filter: /^\./ }, (args) => ({ path: args.path, external: true }));
    } }],
  });
  return result.outputFiles[0].text;
})();

const snapshot = (local: string | null, latest: string | null = null): AiLauncherStatusSnapshot =>
  buildAiLauncherStatusSnapshot({ pathAvailable: 'ready', local: { version: local, resolvedFrom: '/example/bin/agent' }, latest: { version: latest } });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function fixture() {
  const notices: string[] = [];
  const errors: unknown[][] = [];
  const cleared: string[] = [];
  const openedModals: LauncherInstallModalOptions[] = [];
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const terminal = new ShellEvents();
  const entry: AiLauncherCatalogEntry = {
    presetId: 'example-agent', category: 'coding-agent', detectCommand: 'example-agent',
    installCommands: { win32: 'example-agent install', linux: 'example-agent install', darwin: 'example-agent install' },
  };
  let now = 0;
  let timerId = 0;
  let envClears = 0;
  let envRefreshes = 0;
  const document = {
    body: new Element(),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const output = { exports: {} as { default: new () => Plugin } };
  runInNewContext(await source, {
    module: output, exports: output.exports, process, console, activeDocument: document,
    activeWindow: { createDiv: () => new Element(), createSpan: () => new Element(), createEl: () => new Element() },
    Date: class extends Date { static now(): number { return now; } },
    window: {
      setTimeout: (callback: () => void, delay = 0) => {
        timers.set(++timerId, { callback, delay });
        return timerId;
      },
      clearTimeout: (id: number) => timers.delete(id),
    },
    require: (id: string) => {
      if (id === 'obsidian') return { Plugin: class {}, Notice: class { constructor(text: string) { notices.push(text); } }, setIcon: () => {}, setTooltip: (el: Element, text: string) => { el.tooltip = text; } };
      if (id === './i18n') return { t: (key: string, args?: Record<string, string>) => `${key} ${JSON.stringify(args ?? {})}` };
      if (id === './utils/logger') return { errorLog: (...args: unknown[]) => errors.push(args) };
      if (id === './ui/terminal/terminalView') return { TERMINAL_VIEW_TYPE: 'terminal-view', TerminalView: class {} };
      if (id === './ui/terminal/terminalWorkspaceController') return { TerminalWorkspaceController: class {}, waitForTerminalView: (leaf: { view?: unknown }) => Promise.resolve(leaf.view ?? null) };
      if (id === './services/terminal/commandVersionProbe') return {
        compareVersions,
        clearCommandVersionCache: (command = '') => { cleared.push(command); clearCommandVersionCache(command || undefined); },
      };
      if (id === './services/terminal/enrichedShellEnv') return {
        clearEnrichedShellEnvCache: () => { envClears += 1; },
        getEnrichedShellEnv: () => { envRefreshes += 1; return Promise.resolve({ PATH: '/example/bin' }); },
        getCachedEnrichedShellPath: () => '/example/bin',
      };
      if (id === './services/terminal/aiLauncherStatus') return { buildAiLauncherStatusSnapshot, readinessToBadge: (value: string) => value === 'unknown' ? 'checking' : value };
      if (id === './services/terminal/aiLauncherCatalog') return { AI_LAUNCHER_CATALOG: [entry], getInstallCommandForPlatform, getUpgradeCommandForPlatform: () => 'example-agent update', getAiLauncherEntry: (presetId: string) => presetId === entry.presetId ? entry : undefined };
      if (id === './services/terminal/nodeRuntime') return { buildNpmPackageInstallCommand, getNodeRuntimeRecommendation, getNodeDownloadUrl };
      if (id === './ui/terminal/launcherInstallModal') return { LauncherInstallModal: class { constructor(_app: unknown, options: LauncherInstallModalOptions) { openedModals.push(options); } open(): void {} } };
      if (id === './services/terminal/latestVersionRegistry') return { clearLatestVersionCache: () => {} };
      if (id === './ui/terminal/presetScriptIcons') return { renderPresetScriptIcon: () => {} };
      return {};
    },
  });
  const plugin = new output.exports.default();
  plugin.settings = { checkAiLauncherUpdates: false };
  return { plugin, entry, terminal, notices, errors, timers, cleared, openedModals,
    envClears: () => envClears,
    envRefreshes: () => envRefreshes,
    advanceTime: (ms: number) => { now += ms; },
    runNextTimer: async (delayFilter?: number) => {
      const next = Array.from(timers.entries()).find(([, item]) => delayFilter === undefined || item.delay === delayFilter);
      assert.ok(next, 'Expected a scheduled timer');
      timers.delete(next[0]);
      now += next[1].delay;
      next[1].callback();
      await flush();
    },
    tick: async (elapsed = 5_000) => {
      now += elapsed;
      const next = timers.entries().next().value as [number, { callback: () => void; delay: number }] | undefined;
      assert.ok(next, 'An unfinished update must retain a scheduled check');
      timers.delete(next[0]);
      next[1].callback();
      await flush();
    },
  };
}

test('update monitoring survives an unavailable registry and stops only after a version increase', async () => {
  const f = await fixture();
  let version = '1.0.0';
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot(version));
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0'), 'upgrade', f.terminal);
  await flush();
  assert.equal(f.notices.length, 0);
  version = '2.0.0';
  await f.tick();
  assert.ok(f.notices[0].includes('launcherUpdated'));
  assert.equal(f.timers.size, 0);
  assert.equal(f.terminal.listeners.size, 0);
  assert.deepEqual(f.cleared, ['example-agent', 'example-agent']);
});

test('command completion immediately rechecks the target version and ignores intermediate or missing versions', async () => {
  const f = await fixture();
  let version: string | null = null;
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot(version));
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0', '3.0.0'), 'upgrade', f.terminal);
  await flush();
  version = '2.0.0';
  f.terminal.complete();
  await flush();
  assert.equal(f.notices.length, 0);
  version = '3.0.0';
  f.terminal.complete();
  await flush();
  assert.ok(f.notices[0].includes('3.0.0'));
  assert.equal(f.timers.size, 0);
});

test('superseding or stopping a monitor discards pending results and releases shell listeners', async () => {
  const f = await fixture();
  let finish!: (value: AiLauncherStatusSnapshot) => void;
  f.plugin.refreshAiLauncherSnapshot = () => new Promise((resolve) => { finish = resolve; });
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0', '2.0.0'), 'upgrade', f.terminal);
  const older = finish;
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0', '3.0.0'), 'upgrade', f.terminal);
  older(snapshot('2.0.0'));
  await flush();
  assert.equal(f.notices.length, 0);
  assert.equal(f.terminal.listeners.size, 1);
  f.plugin.stopUpgradeWatchdog(f.entry.presetId);
  finish(snapshot('3.0.0'));
  await flush();
  assert.equal(f.notices.length, 0);
  assert.equal(f.terminal.listeners.size, 0);
  assert.equal(f.timers.size, 0);
});

test('slow updates remain monitored beyond two minutes and timeouts do not claim success', async () => {
  const f = await fixture();
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot('1.0.0', '2.0.0'));
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0', '2.0.0'), 'upgrade', f.terminal);
  await flush();
  await f.tick(3 * 60_000);
  assert.equal(f.notices.length, 0);
  await f.tick(7 * 60_000);
  assert.ok(f.notices[0].includes('launcherUpdateCheckTimedOut'));
  assert.equal(f.terminal.listeners.size, 0);
  assert.equal(f.timers.size, 0);
});

test('an open launcher menu receives new snapshots and releases its subscription on close', async () => {
  const f = await fixture();
  f.plugin.setAiLauncherSnapshot(f.entry.presetId, snapshot('1.0.0', '2.0.0'));
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot('1.0.0', '2.0.0'));
  const item = f.plugin.createAiLauncherMenuItem({ id: f.entry.presetId, name: 'Example agent', actions: [] }, f.entry);
  const menu = new Element();
  menu.appendChild(item);
  f.plugin.mountPresetScriptsMenu(menu);
  await flush();
  f.plugin.setAiLauncherSnapshot(f.entry.presetId, snapshot('2.0.0', '2.0.0'));
  assert.equal(item.dataset.availability, 'ready');
  assert.ok(item.tooltip.includes('2.0.0'));
  f.plugin.closePresetScriptsMenu();
  assert.equal(f.plugin._aiLauncherSnapshotListeners.size, 0);
});

test('a missing launcher exposes installation instructions in its menu action', async () => {
  const f = await fixture();
  const missing = buildAiLauncherStatusSnapshot({ pathAvailable: 'not-installed', local: { version: null, resolvedFrom: null }, latest: null });
  f.plugin.setAiLauncherSnapshot(f.entry.presetId, missing);
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(missing);
  const item = f.plugin.createAiLauncherMenuItem({ id: f.entry.presetId, name: 'Example agent', actions: [] }, f.entry);
  const button = item.children.find((child) => child.className.includes('preset-scripts-menu-action-setup'));
  assert.ok(button);
  assert.equal(button.toggles.get('is-hidden'), false);
  assert.ok(button.attributes.get('aria-label')?.includes('aiLauncherInstallInstructions'));
  button.listeners.get('click')?.({ stopPropagation: () => {} });
  assert.equal(f.openedModals.length, 1);
  assert.equal(f.openedModals[0].installCommand, 'example-agent install');
  assert.equal(f.openedModals[0].updateAvailable, false);
});

test('npm installation commands remain visible when Node.js is missing, with execution gated on setup', async () => {
  const f = await fixture();
  f.entry.npmPackage = '@example/agent';
  f.entry.installCommands = { win32: 'npm install -g @example/agent', linux: 'npm install -g @example/agent', darwin: 'npm install -g @example/agent' };
  const missing = buildAiLauncherStatusSnapshot({
    pathAvailable: 'not-installed', local: { version: null, resolvedFrom: null }, latest: null,
    nodeRuntime: {
      customNodePath: null,
      node: { command: 'node', availability: 'not-installed', version: null, path: null },
      npm: { command: 'npm', availability: 'not-installed', version: null, path: null },
    },
  });
  f.plugin.setAiLauncherSnapshot(f.entry.presetId, missing);
  assert.equal(f.plugin.openAiLauncherInstallModalForPreset({ id: f.entry.presetId, name: 'Example agent', actions: [] }), true);
  assert.equal(f.openedModals[0].installCommand, 'npm install -g @example/agent');
  assert.equal(f.openedModals[0].installCommandKind, 'node-missing');
  assert.equal(f.openedModals[0].onRunInstall, undefined);
});

test('native install commands remain available without requiring an npm runtime', async () => {
  const f = await fixture();
  f.entry.npmPackage = '@example/agent';
  f.entry.installCommands = { win32: 'example-agent install', linux: 'example-agent install', darwin: 'example-agent install' };
  const missing = { ...snapshot(null), nodeRuntime: {
    customNodePath: null,
    node: { command: 'node', availability: 'not-installed' as const, version: null, path: null },
    npm: { command: 'npm', availability: 'not-installed' as const, version: null, path: null },
  } };
  assert.equal(f.plugin.resolveLauncherInstallPlan(f.entry, missing).kind, 'launcher');
});

test('an older in-flight snapshot cannot overwrite the newer detected version', async () => {
  const f = await fixture();
  const releases: Array<(value: { pathAvailable: 'ready'; localVersion: CommandVersionResult }) => void> = [];
  f.plugin.probeLauncher = () => new Promise((resolve) => releases.push(resolve));
  const first = f.plugin.refreshAiLauncherSnapshot(f.entry);
  const second = f.plugin.refreshAiLauncherSnapshot(f.entry);
  const result = (version: string): { pathAvailable: 'ready'; localVersion: CommandVersionResult } => ({ pathAvailable: 'ready', localVersion: { version, resolvedFrom: '/example/bin/agent', rawOutput: version, installations: [], discoveryErrors: [] } });
  releases[1](result('2.0.0'));
  await second;
  releases[0](result('1.0.0'));
  await first;
  assert.equal(f.plugin.getAiLauncherSnapshot(f.entry.presetId)?.local, '2.0.0');
});

test('completion during a pending check queues one fresh check without concurrent probes', async () => {
  const f = await fixture();
  let calls = 0;
  let release!: (value: AiLauncherStatusSnapshot) => void;
  f.plugin.refreshAiLauncherSnapshot = () => {
    calls += 1;
    return calls === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(snapshot('2.0.0'));
  };
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0'), 'upgrade', f.terminal);
  f.terminal.complete();
  f.terminal.complete();
  assert.equal(calls, 1);
  release(snapshot('1.0.0'));
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.notices.length, 1);
  assert.ok(f.notices[0].includes('launcherUpdated'));
});

test('failed commands refresh diagnostics and report failure without claiming an update', async () => {
  const f = await fixture();
  let calls = 0;
  f.plugin.refreshAiLauncherSnapshot = () => { calls += 1; return Promise.resolve(snapshot('1.0.0')); };
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0'), 'upgrade', f.terminal);
  await flush();
  f.terminal.complete(1);
  await flush();
  assert.equal(calls, 2);
  assert.ok(f.notices[0].includes('runFailed'));
  assert.equal(f.timers.size, 0);
  assert.equal(f.terminal.listeners.size, 0);
});

test('a closed update terminal releases its monitor on the next check', async () => {
  const f = await fixture();
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot('1.0.0'));
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0'), 'upgrade', f.terminal);
  await flush();
  f.terminal.alive = false;
  await f.tick();
  assert.equal(f.timers.size, 0);
  assert.equal(f.terminal.listeners.size, 0);
  assert.equal(f.notices.length, 0);
});

test('automatic completion rechecks a real upgraded executable and publishes its version', async (context) => {
  const f = await fixture();
  const directory = await mkdtemp(path.join(tmpdir(), 'termy-auto-update-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  context.after(() => clearCommandVersionCache(f.entry.detectCommand));
  globalThis.window = { require: createRequire(import.meta.url), setTimeout, clearTimeout } as unknown as Window & typeof globalThis;
  const executable = path.join(directory, process.platform === 'win32' ? 'example-agent.cmd' : 'example-agent');
  const writeVersion = (version: string) => writeFile(executable, process.platform === 'win32'
    ? `@echo off\r\necho example-agent ${version}\r\n` : `#!/bin/sh\nprintf 'example-agent ${version}\\n'\n`, { mode: 0o755 });
  const env = { ...process.env, [getPathEnvKey(process.env)]: directory };
  let checked: Promise<AiLauncherStatusSnapshot>;
  f.plugin.refreshAiLauncherSnapshot = () => {
    checked = probeCommandVersion('example-agent', { env, commonDirectories: [] }).then((local) => {
      const value = buildAiLauncherStatusSnapshot({ pathAvailable: 'ready', local, latest: { version: '2.0.0' } });
      f.plugin.setAiLauncherSnapshot(f.entry.presetId, value);
      return value;
    });
    return checked;
  };
  await writeVersion('1.0.0');
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0', '2.0.0'), 'upgrade', f.terminal);
  await checked!;
  await flush();
  assert.equal(f.plugin.getAiLauncherSnapshot(f.entry.presetId)?.local, '1.0.0');
  await writeVersion('2.0.0');
  f.terminal.complete();
  await checked!;
  await flush();
  assert.equal(f.plugin.getAiLauncherSnapshot(f.entry.presetId)?.local, '2.0.0');
  assert.ok(f.notices[0].includes('2.0.0'));
  assert.equal(f.timers.size, 0);
});

test('non-OSC133 prompt returns trigger an immediate recheck and report the preset display name', async () => {
  const f = await fixture();
  let version = '1.0.0';
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot(version, '2.0.0'));
  f.plugin.startUpgradeWatchdog(f.entry, snapshot('1.0.0', '2.0.0'), 'upgrade', f.terminal, 'Example Agent');
  await flush();
  // Startup prompts within the initial 200ms grace window are ignored.
  f.terminal.prompt();
  assert.equal(Array.from(f.timers.values()).some((item) => item.delay === 250), false);

  f.advanceTime(500);
  version = '2.0.0';
  f.terminal.prompt();
  await f.runNextTimer(250);
  assert.equal(f.notices.length, 1);
  assert.ok(f.notices[0].includes('Example Agent'));
  assert.ok(f.notices[0].includes('2.0.0'));
  assert.equal(f.timers.size, 0);
  assert.equal(f.terminal.promptListeners.size, 0);
});

test('install monitoring refreshes enriched shell PATH before re-probing missing launchers', async () => {
  const f = await fixture();
  const missing = buildAiLauncherStatusSnapshot({ pathAvailable: 'not-installed', local: { version: null, resolvedFrom: null }, latest: null });
  let installed = false;
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(installed ? snapshot('1.2.0') : missing);
  f.plugin.startUpgradeWatchdog(f.entry, missing, 'install', f.terminal, 'Example Agent');
  await flush();
  assert.equal(f.envClears(), 0);
  assert.equal(f.envRefreshes(), 0);

  installed = true;
  await f.tick();
  assert.equal(f.envClears(), 1);
  assert.equal(f.envRefreshes(), 1);
  assert.equal(f.notices.length, 1);
  assert.ok(f.notices[0].includes('launcherInstalled'));
  assert.ok(f.notices[0].includes('Example Agent'));
});

test('runLauncherCommand writes and monitors the newly opened leaf even when another terminal is active', async () => {
  const f = await fixture();
  const olderTerminal = new ShellEvents();
  const newTerminal = new ShellEvents();
  const targetLeaf: { view?: unknown; updateHeader?: () => void } = {};
  const newView = {
    leaf: targetLeaf,
    getViewType: () => 'terminal-view',
    waitForTerminalInstance: () => Promise.resolve(newTerminal),
  };
  const olderView = {
    leaf: {},
    getViewType: () => 'terminal-view',
    waitForTerminalInstance: () => Promise.resolve(olderTerminal),
  };
  f.plugin.getLeafForNewTerminal = () => targetLeaf;
  f.plugin.activateTerminalView = () => {
    targetLeaf.view = newView;
    return Promise.resolve();
  };
  f.plugin.getActiveTerminalView = () => olderView;
  f.plugin.focusTerminalView = () => {};
  f.plugin.refreshAiLauncherSnapshot = () => Promise.resolve(snapshot('2.0.0', '2.0.0'));
  f.plugin.setAiLauncherSnapshot(f.entry.presetId, snapshot('1.0.0', '2.0.0'));

  await f.plugin.runLauncherCommand(
    { id: f.entry.presetId, name: 'Example Agent', actions: [] },
    f.entry,
    'example-agent update',
    'upgrade',
  );
  await flush();
  assert.deepEqual(olderTerminal.written, []);
  assert.deepEqual(newTerminal.written, ['example-agent update\r']);
  assert.equal(olderTerminal.listeners.size, 0);
  assert.ok(f.notices[0].includes('Example Agent'));
});

test('terminal activity refreshes open launcher surfaces and invalidates stale menu cache on next open', async () => {
  const f = await fixture();
  let refreshes = 0;
  f.plugin.setAiLauncherSnapshot(f.entry.presetId, snapshot('1.0.0', '2.0.0'));
  f.plugin.refreshAiLauncherAvailability = () => { refreshes += 1; return Promise.resolve(); };
  f.plugin.showPresetScriptsMenuAtPoint = () => {};

  // No open surface: terminal completion marks cache dirty without spawning background probes.
  f.plugin.handleTerminalLauncherActivity('command-settled');
  assert.equal(f.timers.size, 0);
  assert.equal(refreshes, 0);

  // Opening the menu consumes the dirty flag and clears the 60s version cache synchronously.
  f.plugin.togglePresetScriptsMenu({ clientX: 0, clientY: 0 });
  await flush();
  assert.deepEqual(f.cleared, ['']);
  assert.equal(refreshes, 1);

  // Reopening immediately without new terminal/window activity reuses the warm cache.
  f.plugin.togglePresetScriptsMenu({ clientX: 0, clientY: 0 });
  await flush();
  assert.deepEqual(f.cleared, ['']);
  assert.equal(refreshes, 2);

  // While a launcher surface is subscribed, window focus or command completion auto-refreshes.
  const unsubscribe = f.plugin.onAiLauncherSnapshotsChanged(() => {});
  f.plugin.handleExternalLauncherActivity();
  await f.runNextTimer(350);
  assert.equal(refreshes, 3);
  assert.deepEqual(f.cleared, ['', '']);
  unsubscribe();
});
