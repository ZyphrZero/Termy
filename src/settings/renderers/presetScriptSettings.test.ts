import * as assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import type { RendererContext } from '../types';
import { DEFAULT_PRESET_SCRIPTS, type PresetScript } from '../settings.ts';
import { getAiLauncherEntry } from '../../services/terminal/aiLauncherCatalog.ts';
import type { AiLauncherCatalogEntry } from '../../services/terminal/aiLauncherCatalog';
import type { AiLauncherStatusSnapshot } from '../../services/terminal/aiLauncherStatus';
import { en } from '../../i18n/locales/en.ts';
import { zhCN } from '../../i18n/locales/zh-CN.ts';
import { ja } from '../../i18n/locales/ja.ts';
import { ko } from '../../i18n/locales/ko.ts';
import { ru } from '../../i18n/locales/ru.ts';

// Exercise UI state with lightweight elements; CLI cache behavior is tested with real processes separately.
class RowElement {
  textContent = '';
  disabled = false;
  isConnected = true;
  readonly children: RowElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (event?: { stopPropagation(): void }) => void>();
  readonly classes = new Set<string>();
  readonly classList = {
    add: (...names: string[]) => names.forEach((name) => this.classes.add(name)),
    remove: (...names: string[]) => names.forEach((name) => this.classes.delete(name)),
    toggle: (name: string, force: boolean) => this.toggleClass(name, force),
  };
  toggleClass(name: string, force: boolean): void {
    if (force) this.classes.add(name);
    else this.classes.delete(name);
  }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  setText(value: string): void { this.textContent = value; }
  empty(): void { this.children.length = 0; }
  createDiv(options: { cls?: string; text?: string } = {}): RowElement {
    return this.createEl('div', options);
  }
  createSpan(options: { cls?: string; text?: string } = {}): RowElement {
    return this.createEl('span', options);
  }
  createEl(_tag: string, options: { cls?: string; text?: string } = {}): RowElement {
    const child = new RowElement();
    options.cls?.split(' ').forEach((name) => child.classes.add(name));
    child.textContent = options.text ?? '';
    this.children.push(child);
    return child;
  }
  addEventListener(event: string, listener: (event?: { stopPropagation(): void }) => void): void { this.listeners.set(event, listener); }
  findByClass(name: string): RowElement | undefined {
    if (this.classes.has(name)) return this;
    for (const child of this.children) {
      const match = child.findByClass(name);
      if (match) return match;
    }
    return undefined;
  }
  findAllByClass(name: string): RowElement[] {
    const matches: RowElement[] = this.classes.has(name) ? [this] : [];
    for (const child of this.children) {
      matches.push(...child.findAllByClass(name));
    }
    return matches;
  }
}

class TestSetting {
  readonly settingEl = new RowElement();
  constructor(container?: RowElement) {
    this.settingEl.classes.add('setting-item');
    container?.children.push(this.settingEl);
  }
  setName(): this { return this; }
  setDesc(): this { return this; }
  setHeading(): this { this.settingEl.classes.add('setting-item-heading'); return this; }
  addToggle(): this { return this; }
}

const createdToggles: TestToggle[] = [];

class TestToggle {
  readonly toggleEl = new RowElement();
  readonly containerEl: RowElement;
  value = false;
  change?: (value: boolean) => void;
  constructor(containerEl: RowElement) {
    this.containerEl = containerEl;
    createdToggles.push(this);
  }
  setValue(value: boolean): this { this.value = value; return this; }
  onChange(callback: (value: boolean) => void): this { this.change = callback; return this; }
}

type Elements = {
  badge: RowElement;
  versionEl: RowElement;
  installationsButton: RowElement;
  updateButton: RowElement;
  installButton: RowElement;
};

type PresetSettings = {
  render(container: RowElement): void;
  refreshLauncherStatuses(button: RowElement): Promise<void>;
  attachLauncherSnapshotInfo(elements: Elements, entry: AiLauncherCatalogEntry): void;
  renderPresetScriptsList(list: { isConnected: boolean; empty(): void; createDiv(): RowElement }): void;
  dispose(): void;
};

const constructor = (async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./presetScriptSettings.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'ui-boundaries',
      setup(plugin) {
        plugin.onResolve({ filter: /\/(presetScriptModal|presetScriptIcons|launcherInstallationsModal)$/ },
          (args) => ({ path: args.path, external: true }));
      },
    }],
  });
  const output = { exports: {} as { PresetScriptSettings: new (context: RendererContext) => PresetSettings } };
  const nodeRequire = createRequire(import.meta.url);
  runInNewContext(result.outputFiles[0].text, {
    module: output, exports: output.exports, process, console,
    require: (id: string) => {
      if (id === 'obsidian') return { Modal: class {}, Setting: TestSetting, ToggleComponent: TestToggle, setIcon: () => {}, getLanguage: () => 'en' };
      if (id.endsWith('/presetScriptIcons')) return { renderPresetScriptIcon: () => {} };
      if (/\/(presetScriptModal|presetScriptIcons|launcherInstallationsModal)$/.test(id)) return {};
      return nodeRequire(id);
    },
  });
  return output.exports.PresetScriptSettings;
})();

const snapshot = (readiness: AiLauncherStatusSnapshot['readiness']): AiLauncherStatusSnapshot => ({
  readiness, local: readiness === 'not-installed' ? null : '1.0.0', latest: '2.0.0',
  installations: [], installationIssue: null, discoveryErrors: [],
});
const elements = (): Elements => ({
  badge: new RowElement(), versionEl: new RowElement(),
  installationsButton: new RowElement(), updateButton: new RowElement(),
  installButton: new RowElement(),
});

async function fixture(launcher?: AiLauncherCatalogEntry) {
  const Constructor = await constructor;
  createdToggles.length = 0;
  const listeners = new Set<(id: string, value: AiLauncherStatusSnapshot) => void>();
  const presetListeners = new Set<() => void>();
  const snapshots = new Map<string, AiLauncherStatusSnapshot>();
  const entry: AiLauncherCatalogEntry = launcher ?? {
    presetId: 'example-launcher', category: 'coding-agent', detectCommand: 'example-cli',
    upgradeCommands: { win32: 'example-cli upgrade', darwin: 'example-cli upgrade', linux: 'example-cli upgrade' },
  };
  const plugin = {
    settings: { presetScripts: [] as PresetScript[] },
    saveSettings: () => Promise.resolve(),
    getAiLauncherSnapshot: (id: string) => snapshots.get(id) ?? snapshot('ready'),
    refreshAiLauncherSnapshot: () => Promise.resolve(snapshot('ready')),
    refreshAiLauncherStatusFromSettings: (_options: { force?: boolean }): Promise<void> => Promise.resolve(),
    openAiLauncherInstallModalForPreset: (_script: PresetScript) => true,
    onAiLauncherSnapshotsChanged: (listener: (id: string, value: AiLauncherStatusSnapshot) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onPresetScriptsChanged: (listener: () => void) => {
      presetListeners.add(listener);
      return () => { presetListeners.delete(listener); };
    },
  };
  return {
    settings: new Constructor({ plugin } as unknown as RendererContext), entry, listeners, presetListeners, snapshots, plugin,
    emit: (value: AiLauncherStatusSnapshot, id = entry.presetId) => {
      snapshots.set(id, value);
      listeners.forEach((listener) => listener(id, value));
    },
    emitPresetScriptsChanged: () => {
      presetListeners.forEach((listener) => listener());
    },
  };
}

test('launcher row updates its own badge and button from the same snapshot', async () => {
  const f = await fixture();
  const row = elements();
  f.settings.attachLauncherSnapshotInfo(row, f.entry);
  assert.equal(row.updateButton.classes.has('is-hidden'), true);
  f.emit(snapshot('update-available'));
  assert.equal(row.badge.classes.has('is-update-available'), true);
  assert.equal(row.versionEl.textContent, 'v1.0.0 → v2.0.0');
  assert.equal(row.updateButton.classes.has('is-hidden'), false);
  f.emit(snapshot('ready'));
  assert.equal(row.updateButton.classes.has('is-hidden'), true);
  f.settings.dispose();
});

test('missing launcher rows show installation guidance and hide it once installed', async () => {
  const f = await fixture();
  const row = elements();
  f.settings.attachLauncherSnapshotInfo(row, f.entry);
  assert.equal(row.installButton.classes.has('is-hidden'), true);
  f.emit(snapshot('not-installed'));
  assert.equal(row.installButton.classes.has('is-hidden'), false);
  assert.equal(row.updateButton.classes.has('is-hidden'), true);
  f.emit(snapshot('unknown'));
  assert.equal(row.installButton.classes.has('is-hidden'), true);
  f.emit(snapshot('ready'));
  assert.equal(row.installButton.classes.has('is-hidden'), true);
  f.settings.dispose();
});

test('the install instructions button opens guidance for its own preset without executing a command', async () => {
  const entry = getAiLauncherEntry('codex');
  const preset = DEFAULT_PRESET_SCRIPTS.find((script) => script.id === 'codex');
  assert.ok(entry);
  assert.ok(preset);
  const f = await fixture(entry);
  f.plugin.settings.presetScripts = [preset];
  f.plugin.getAiLauncherSnapshot = () => snapshot('not-installed');
  const opened: string[] = [];
  f.plugin.openAiLauncherInstallModalForPreset = (script) => { opened.push(script.id); return true; };
  const list = new RowElement();
  f.settings.renderPresetScriptsList(list);
  const button = list.findByClass('preset-script-launcher-install');
  assert.ok(button, 'Missing launchers must expose installation instructions');
  assert.equal(button.textContent, 'Install instructions');
  assert.equal(button.classes.has('is-hidden'), false);
  button.listeners.get('click')?.({ stopPropagation: () => {} });
  assert.deepEqual(opened, ['codex']);
  f.settings.dispose();
});

test('workflow refresh forces detection, blocks repeat clicks, and updates upgraded launcher rows', async () => {
  const f = await fixture();
  const container = new RowElement();
  f.settings.render(container);
  const button = container.findByClass('preset-scripts-refresh-btn');
  assert.ok(button, 'The workflow header must expose refresh detection');
  assert.equal(button.textContent, 'Refresh detection');
  assert.equal(button.attributes.get('type'), 'button');
  const row = elements();
  f.settings.attachLauncherSnapshotInfo(row, f.entry);
  f.emit(snapshot('update-available'));

  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  let calls = 0;
  f.plugin.refreshAiLauncherStatusFromSettings = (options) => {
    calls += 1;
    assert.equal(options.force, true);
    return pending;
  };
  button.listeners.get('click')?.();
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'Detecting…');
  button.listeners.get('click')?.();
  assert.equal(calls, 1);
  f.emit({ ...snapshot('ready'), local: '2.0.0' });
  finish();
  await pending;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Refresh detection');
  assert.equal(row.versionEl.textContent, 'v2.0.0');
  assert.equal(row.updateButton.classes.has('is-hidden'), true);
  f.settings.dispose();
});

test('workflow refresh restores the button after failure and ignores closed settings', async () => {
  const f = await fixture();
  const button = new RowElement();
  let calls = 0;
  f.plugin.refreshAiLauncherStatusFromSettings = () => {
    calls += 1;
    return Promise.reject(new Error('Detection failed'));
  };
  await assert.rejects(f.settings.refreshLauncherStatuses(button), /Detection failed/);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Refresh detection');
  f.settings.dispose();
  await f.settings.refreshLauncherStatuses(button);
  assert.equal(calls, 1);
});

test('list refresh releases old row subscriptions and tab disposal releases the current rows', async () => {
  const f = await fixture();
  const previous = elements();
  f.settings.attachLauncherSnapshotInfo(previous, f.entry);
  assert.equal(f.listeners.size, 1);
  f.settings.renderPresetScriptsList({ isConnected: true, empty: () => {}, createDiv: () => new RowElement() });
  assert.equal(f.listeners.size, 0);
  const current = elements();
  f.settings.attachLauncherSnapshotInfo(current, f.entry);
  f.emit(snapshot('update-available'));
  assert.equal(previous.versionEl.textContent, 'v1.0.0');
  assert.equal(current.versionEl.textContent, 'v1.0.0 → v2.0.0');
  f.settings.dispose();
  f.settings.dispose();
  assert.equal(f.listeners.size, 0);
  f.settings.renderPresetScriptsList({
    isConnected: true,
    empty: () => { assert.fail('Closed settings must not rebuild the list'); },
    createDiv: () => { throw new Error('Closed settings must not subscribe to rows'); },
  });
  f.emit(snapshot('ready'));
  assert.equal(current.updateButton.classes.has('is-hidden'), false);
});

test('external preset script changes re-render the settings list and unsubscribe on dispose', async () => {
  const f = await fixture();
  const container = new RowElement();
  f.settings.render(container);
  const list = container.findByClass('preset-scripts-list');
  assert.ok(list);
  assert.equal(f.presetListeners.size, 1);
  assert.ok(list.findByClass('preset-scripts-empty'));

  const preset = DEFAULT_PRESET_SCRIPTS.find((script) => script.id === 'codex');
  assert.ok(preset);
  f.plugin.settings.presetScripts = [preset];
  f.emitPresetScriptsChanged();
  assert.equal(list.findByClass('preset-scripts-empty'), undefined);
  assert.ok(list.findByClass('preset-script-row'));

  f.settings.dispose();
  assert.equal(f.presetListeners.size, 0);
});

test('coding agent section folds uninstalled or disabled launchers and promotes newly installed ones without re-probing on toggle', async () => {
  const f = await fixture();
  const clonePreset = (id: string, showInStatusBar = true): PresetScript => {
    const found = DEFAULT_PRESET_SCRIPTS.find((script) => script.id === id);
    assert.ok(found);
    return { ...found, showInStatusBar, actions: found.actions.map((action) => ({ ...action })) };
  };
  f.plugin.settings.presetScripts = [
    clonePreset('claude-code', true),
    clonePreset('codex', true),
    clonePreset('opencode', true),
    clonePreset('hermes', false),
  ];
  f.snapshots.set('claude-code', snapshot('ready'));
  f.snapshots.set('codex', snapshot('ready'));
  f.snapshots.set('opencode', snapshot('not-installed'));
  f.snapshots.set('hermes', snapshot('ready'));

  let probeCalls = 0;
  f.plugin.refreshAiLauncherSnapshot = () => {
    probeCalls += 1;
    return Promise.resolve(snapshot('ready'));
  };

  const list = new RowElement();
  f.settings.renderPresetScriptsList(list);
  assert.equal(probeCalls, 4);

  const sectionTitleRow = list.findByClass('preset-scripts-list-section-title-row');
  const sectionTitle = list.findByClass('preset-scripts-list-section-title');
  const sectionCount = list.findByClass('preset-scripts-list-section-count');
  assert.equal(sectionTitle?.textContent, 'Coding agent');
  assert.equal(sectionCount?.textContent, '2 / 4 active');
  assert.equal(sectionTitleRow?.findByClass('preset-scripts-list-section-desc'), undefined);

  // Only the 2 active launchers render in the primary list while the drawer is collapsed.
  const rowsCollapsed = list.findAllByClass('preset-script-row');
  assert.equal(rowsCollapsed.length, 2);
  assert.equal(rowsCollapsed[0].attributes.get('title'), 'Terminal: claude');
  assert.equal(rowsCollapsed[0].findByClass('preset-script-inline-command'), undefined);
  assert.equal(rowsCollapsed[0].findByClass('preset-script-command'), undefined);

  const drawerToggle = list.findByClass('preset-scripts-drawer-toggle');
  assert.ok(drawerToggle);
  assert.equal(drawerToggle.attributes.get('aria-expanded'), 'false');
  assert.equal(drawerToggle.findByClass('preset-scripts-drawer-summary')?.textContent, 'OpenCode · Hermes');

  // Expanding the drawer renders all 4 rows without re-spawning version probes.
  drawerToggle.listeners.get('click')?.();
  assert.equal(probeCalls, 4);
  assert.equal(list.findByClass('preset-scripts-drawer-toggle')?.attributes.get('aria-expanded'), 'true');
  assert.equal(list.findAllByClass('preset-script-row').length, 4);

  // Collapse again, then emit a ready snapshot for OpenCode to verify automatic promotion.
  list.findByClass('preset-scripts-drawer-toggle')?.listeners.get('click')?.();
  assert.equal(list.findAllByClass('preset-script-row').length, 2);
  f.emit(snapshot('ready'), 'opencode');
  await Promise.resolve();
  assert.equal(list.findByClass('preset-scripts-list-section-count')?.textContent, '3 / 4 active');
  assert.equal(list.findAllByClass('preset-script-row').length, 3);
  assert.equal(list.findByClass('preset-scripts-drawer-summary')?.textContent, 'Hermes');
  f.settings.dispose();
});

test('customized built-in launchers and custom workflows render single-line previews and fold disabled workflows', async () => {
  const f = await fixture();
  const claudeDefault = DEFAULT_PRESET_SCRIPTS.find((script) => script.id === 'claude-code');
  assert.ok(claudeDefault);
  const customClaude: PresetScript = {
    ...claudeDefault,
    actions: [{ ...claudeDefault.actions[0], value: 'claude --continue' }],
  };
  const activeWorkflow: PresetScript = {
    id: 'custom-status',
    name: 'Git status',
    icon: 'terminal',
    actions: [{ id: 'a1', type: 'terminal-command', value: 'git status -sb', enabled: true, note: '' }],
    terminalTitle: '',
    showInStatusBar: true,
    showInCommandPalette: true,
    autoOpenTerminal: true,
    runInNewTerminal: false,
  };
  const disabledWorkflow: PresetScript = {
    id: 'custom-pull',
    name: 'Pull latest',
    icon: 'terminal',
    actions: [{ id: 'a2', type: 'terminal-command', value: 'git pull --rebase', enabled: true, note: '' }],
    terminalTitle: '',
    showInStatusBar: false,
    showInCommandPalette: true,
    autoOpenTerminal: true,
    runInNewTerminal: false,
  };

  f.plugin.settings.presetScripts = [customClaude, activeWorkflow, disabledWorkflow];
  f.snapshots.set('claude-code', snapshot('ready'));

  const list = new RowElement();
  f.settings.renderPresetScriptsList(list);

  // Customized Claude Code renders an inline customized command pill on the same row.
  const rows = list.findAllByClass('preset-script-row');
  assert.equal(rows.length, 2);
  const claudeInline = rows[0].findByClass('preset-script-inline-command');
  assert.ok(claudeInline);
  assert.equal(claudeInline.classes.has('is-customized'), true);
  assert.equal(claudeInline.textContent, 'Terminal: claude --continue');

  // Custom workflow renders inline preview without a second-line command element.
  const workflowInline = rows[1].findByClass('preset-script-inline-command');
  assert.ok(workflowInline);
  assert.equal(workflowInline.classes.has('is-customized'), false);
  assert.equal(workflowInline.textContent, 'Terminal: git status -sb');
  assert.equal(rows[1].findByClass('preset-script-command'), undefined);

  const counts = list.findAllByClass('preset-scripts-list-section-count').map((el) => el.textContent);
  assert.deepEqual(counts, ['1 / 1 active', '1 / 2 enabled']);

  // Disabled custom workflow is folded into the workflow drawer and promotes when re-enabled.
  const drawerToggle = list.findByClass('preset-scripts-drawer-toggle');
  assert.ok(drawerToggle);
  assert.equal(drawerToggle.findByClass('preset-scripts-drawer-summary')?.textContent, 'Pull latest');
  drawerToggle.listeners.get('click')?.();
  assert.equal(list.findAllByClass('preset-script-row').length, 3);

  const disabledToggle = createdToggles.at(-1);
  assert.ok(disabledToggle?.change);
  disabledToggle.change(true);
  assert.equal(list.findByClass('preset-scripts-drawer-toggle'), undefined);
  assert.deepEqual(
    list.findAllByClass('preset-scripts-list-section-count').map((el) => el.textContent),
    ['1 / 1 active', '2 / 2 enabled'],
  );
  f.settings.dispose();
});

test('preset workflow section places a clean heading above the card and keeps toolbar and options inside', async () => {
  const f = await fixture();
  const container = new RowElement();
  f.settings.render(container);

  assert.equal(container.children.length, 1);
  const groupEl = container.children[0];
  assert.equal(groupEl.classes.has('terminal-settings-group'), true);
  assert.equal(groupEl.children.length, 2);
  assert.equal(groupEl.children[0].classes.has('setting-item-heading'), true);
  const scriptCard = groupEl.children[1];
  assert.equal(scriptCard.classes.has('settings-card'), true);
  const toolbar = scriptCard.findByClass('preset-scripts-toolbar');
  assert.ok(toolbar);
  assert.ok(toolbar.findByClass('preset-scripts-refresh-btn'));
  const addBtn = toolbar.findByClass('preset-scripts-add-btn');
  assert.ok(addBtn);
  assert.equal(addBtn.classes.has('mod-cta'), true);
  assert.ok(scriptCard.findByClass('preset-scripts-list'));
  assert.equal(scriptCard.children.filter((child) => child.classes.has('setting-item')).length, 2);
  assert.ok(scriptCard.findByClass('ai-launcher-offline-hint'));
  f.settings.dispose();
});

test('all locales provide compact preset drawer keys and streamlined descriptions while keeping Coding agent label', () => {
  assert.equal(en.settingsDetails.terminal.aiLauncherCategoryCodingAgent, 'Coding agent');
  assert.equal(zhCN.settingsDetails.terminal.aiLauncherCategoryCodingAgent, 'Coding agent');

  for (const locale of [en, zhCN, ja, ko, ru]) {
    const terminal = locale.settingsDetails.terminal;
    assert.ok(terminal.presetScriptsSectionActiveCount.includes('{{active}}'));
    assert.ok(terminal.presetScriptsWorkflowEnabledCount.includes('{{active}}'));
    assert.ok(terminal.aiLauncherCollapsedUnavailableOrDisabled.includes('{{count}}'));
    assert.ok(terminal.presetScriptsCollapsedDisabled.includes('{{count}}'));
    assert.ok(terminal.presetScriptsDrawerCollapse.length > 0);
    assert.equal(terminal.hideUnavailableAiLaunchersDesc.includes('Antigravity CLI'), false);
    assert.equal(terminal.checkAiLauncherUpdatesDesc.includes('Antigravity CLI'), false);
  }
});
