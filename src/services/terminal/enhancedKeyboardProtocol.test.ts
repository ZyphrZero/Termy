import * as assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeBinaryInput,
  EnhancedKeyboardProtocol,
  evaluateKeyboardDecision,
  formatPastedTerminalText,
  hasNonTextOnlyClipboardFormats,
  hasNonTextOnlyClipboardItems,
  type EnhancedKeyboardProtocolHandlers,
  type KeyboardDecisionContext,
  type KeyboardEventLike,
} from './enhancedKeyboardProtocol.ts';

function createKeyboardEvent(
  key: string,
  overrides: Partial<KeyboardEventLike> = {}
): KeyboardEventLike & { prevented: boolean } {
  const event: KeyboardEventLike & { prevented: boolean } = {
    type: 'keydown',
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    key,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
    ...overrides,
  };

  return event;
}

function createProtocolHarness(
  overrides: Partial<EnhancedKeyboardProtocolHandlers> = {},
  decisionContext: Partial<KeyboardDecisionContext> | (() => Partial<KeyboardDecisionContext>) = {},
) {
  const queuedInput: string[] = [];
  const binaryWrites: Uint8Array[] = [];
  const insertedTexts: string[] = [];
  const pastedTexts: string[] = [];
  const operations: string[] = [];
  const clipboardWrites: string[] = [];
  let selection = 'selected text';
  let clearedSelection = false;
  const errors: Array<{ message: string; error: unknown }> = [];

  const handlers: EnhancedKeyboardProtocolHandlers = {
    queueInput(data) {
      operations.push(`queue:${data}`);
      queuedInput.push(data);
    },
    flushPendingInput() {
      operations.push('flush');
    },
    writeBinary(data) {
      operations.push('binary');
      binaryWrites.push(data);
    },
    hasSelection() {
      return selection.length > 0;
    },
    getSelection() {
      return selection;
    },
    clearSelection() {
      clearedSelection = true;
      selection = '';
    },
    async readClipboardText() {
      return 'clipboard text';
    },
    async writeClipboardText(text) {
      clipboardWrites.push(text);
    },
    insertText(text) {
      operations.push(`insert:${text}`);
      insertedTexts.push(text);
    },
    pasteText(text) {
      operations.push(`paste:${text}`);
      pastedTexts.push(text);
    },
    onError(message, error) {
      errors.push({ message, error });
    },
    ...overrides,
  };

  return {
    protocol: new EnhancedKeyboardProtocol(handlers, decisionContext),
    queuedInput,
    binaryWrites,
    insertedTexts,
    pastedTexts,
    operations,
    clipboardWrites,
    errors,
    get clearedSelection() {
      return clearedSelection;
    },
  };
}

function createWin32ProtocolHarness() {
  const harness = createProtocolHarness();
  const protocol = new EnhancedKeyboardProtocol(
    {
      queueInput(data) {
        harness.operations.push(`queue:${data}`);
        harness.queuedInput.push(data);
      },
      flushPendingInput() {
        harness.operations.push('flush');
      },
      writeBinary(data) {
        harness.operations.push('binary');
        harness.binaryWrites.push(data);
      },
      hasSelection() {
        return false;
      },
      getSelection() {
        return '';
      },
      clearSelection() {},
      async readClipboardText() {
        return 'clipboard text';
      },
      async writeClipboardText() {},
      insertText(text) {
        harness.operations.push(`insert:${text}`);
        harness.insertedTexts.push(text);
      },
      pasteText(text) {
        harness.operations.push(`paste:${text}`);
        harness.pastedTexts.push(text);
      },
    },
    () => ({ shiftEnterMode: 'win32-input-mode' })
  );

  return { harness, protocol };
}

test('evaluateKeyboardDecision keeps Ctrl+C without selection on the xterm default path', () => {
  const event = createKeyboardEvent('c', { ctrlKey: true });
  const decision = evaluateKeyboardDecision(event, { hasSelection: false });
  assert.deepEqual(decision, { type: 'allow-default' });
});

test('evaluateKeyboardDecision routes Shift+Enter through paste-newline path', () => {
  const event = createKeyboardEvent('Enter', { shiftKey: true });
  const decision = evaluateKeyboardDecision(event, { hasSelection: false });
  assert.deepEqual(decision, { type: 'paste-newline' });
});

test('evaluateKeyboardDecision routes Ctrl+Enter through paste-newline path', () => {
  const event = createKeyboardEvent('Enter', { ctrlKey: true });
  const decision = evaluateKeyboardDecision(event, { hasSelection: false });
  assert.deepEqual(decision, { type: 'paste-newline' });
});

test('evaluateKeyboardDecision routes Alt+Enter through paste-newline path', () => {
  const event = createKeyboardEvent('Enter', { altKey: true });
  const decision = evaluateKeyboardDecision(event, { hasSelection: false });
  assert.deepEqual(decision, { type: 'paste-newline' });
});

test('evaluateKeyboardDecision routes Ctrl+Shift+letter through modifyOtherKeys when enabled', () => {
  const event = createKeyboardEvent('C', { ctrlKey: true, shiftKey: true });
  const decision = evaluateKeyboardDecision(event, {
    hasSelection: false,
    extendedKeyboardMode: 'modifyOtherKeys',
  });
  assert.deepEqual(decision, { type: 'send-input', data: '\x1b[27;6;67~' });
});

test('evaluateKeyboardDecision maps Shift+Enter to paste-newline even in win32-input-mode', () => {
  const event = createKeyboardEvent('Enter', { shiftKey: true });
  const decision = evaluateKeyboardDecision(event, {
    hasSelection: false,
    shiftEnterMode: 'win32-input-mode',
  });
  assert.deepEqual(decision, { type: 'paste-newline' });
});

test('handleKeyboardEvent copies the current selection and blocks xterm default handling', async () => {
  const harness = createProtocolHarness();
  const event = createKeyboardEvent('c', { ctrlKey: true });

  const allowed = harness.protocol.handleKeyboardEvent(event);
  await Promise.resolve();

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.clipboardWrites, ['selected text']);
  assert.equal(harness.clearedSelection, true);
});

test('handleKeyboardEvent pastes clipboard text through the terminal write path', async () => {
  const harness = createProtocolHarness();
  const event = createKeyboardEvent('v', { ctrlKey: true });

  const allowed = harness.protocol.handleKeyboardEvent(event);
  await Promise.resolve();

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.pastedTexts, ['clipboard text']);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.operations, ['flush', 'paste:clipboard text']);
});

test('handleKeyboardEvent pastes a newline for Shift+Enter using the bracketed paste path', () => {
  const harness = createProtocolHarness();
  const event = createKeyboardEvent('Enter', { shiftKey: true });

  const allowed = harness.protocol.handleKeyboardEvent(event);

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.pastedTexts, ['\n']);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.operations, ['flush', 'paste:\n']);
});

test('handleKeyboardEvent pastes a newline for Ctrl+Enter using the bracketed paste path', () => {
  const harness = createProtocolHarness();
  const event = createKeyboardEvent('Enter', { ctrlKey: true });

  const allowed = harness.protocol.handleKeyboardEvent(event);

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.pastedTexts, ['\n']);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.operations, ['flush', 'paste:\n']);
});

test('handleKeyboardEvent pastes a newline for Alt+Enter using the bracketed paste path', () => {
  const harness = createProtocolHarness();
  const event = createKeyboardEvent('Enter', { altKey: true });

  const allowed = harness.protocol.handleKeyboardEvent(event);

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.pastedTexts, ['\n']);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.operations, ['flush', 'paste:\n']);
});

test('handleKeyboardEvent pastes a newline for Shift+Enter even in win32-input-mode', () => {
  const { harness, protocol } = createWin32ProtocolHarness();
  const event = createKeyboardEvent('Enter', { shiftKey: true });

  const allowed = protocol.handleKeyboardEvent(event);

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.pastedTexts, ['\n']);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.operations, ['flush', 'paste:\n']);
});

test('handleKeyboardEvent queues win32-input-mode keyup events when configured', () => {
  const { harness, protocol } = createWin32ProtocolHarness();
  const event = createKeyboardEvent('a', { code: 'KeyA', type: 'keyup' });

  const allowed = protocol.handleKeyboardEvent(event);

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.queuedInput, ['\x1b[65;30;97;0;0;1_']);
});

test('handleKeyboardEvent blocks keypress default handling in win32-input-mode', () => {
  const { harness, protocol } = createWin32ProtocolHarness();
  const event = createKeyboardEvent('a', { code: 'KeyA', type: 'keypress' });

  const allowed = protocol.handleKeyboardEvent(event);

  assert.equal(allowed, false);
  assert.equal(event.prevented, true);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.pastedTexts, []);
});

test('handleKeyboardEvent lets xterm handle IME composition keydown events in win32-input-mode', () => {
  const { harness, protocol } = createWin32ProtocolHarness();
  const event = createKeyboardEvent('Process', { code: 'KeyX' }) as KeyboardEventLike & {
    prevented: boolean;
    isComposing?: boolean;
    keyCode?: number;
  };
  event.isComposing = true;
  event.keyCode = 229;

  const allowed = protocol.handleKeyboardEvent(event);

  assert.equal(allowed, true);
  assert.equal(event.prevented, false);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.pastedTexts, []);
});

test('handleKeyboardEvent lets xterm handle win32 IME process keys even when browsers keep the physical key value', () => {
  const { harness, protocol } = createWin32ProtocolHarness();
  const event = createKeyboardEvent('x', { code: 'KeyX' }) as KeyboardEventLike & {
    prevented: boolean;
    keyCode?: number;
  };
  event.keyCode = 229;

  const allowed = protocol.handleKeyboardEvent(event);

  assert.equal(allowed, true);
  assert.equal(event.prevented, false);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.pastedTexts, []);
});

test('handleKeyboardEvent suppresses follow-up win32 shortcut events after local paste handling', async () => {
  const { harness, protocol } = createWin32ProtocolHarness();

  const pasteKeydown = createKeyboardEvent('v', { code: 'KeyV', ctrlKey: true });
  const pasteKeyup = createKeyboardEvent('v', { code: 'KeyV', ctrlKey: true, type: 'keyup' });
  const ctrlKeyup = createKeyboardEvent('Control', {
    code: 'ControlLeft',
    ctrlKey: false,
    type: 'keyup',
  });
  const nextKeydown = createKeyboardEvent('a', { code: 'KeyA' });

  assert.equal(protocol.handleKeyboardEvent(pasteKeydown), false);
  await Promise.resolve();
  assert.deepEqual(harness.pastedTexts, ['clipboard text']);
  assert.deepEqual(harness.insertedTexts, []);
  assert.deepEqual(harness.queuedInput, []);
  assert.deepEqual(harness.operations, ['flush', 'paste:clipboard text']);

  assert.equal(protocol.handleKeyboardEvent(pasteKeyup), false);
  assert.equal(pasteKeyup.prevented, true);
  assert.deepEqual(harness.queuedInput, []);

  assert.equal(protocol.handleKeyboardEvent(ctrlKeyup), false);
  assert.equal(ctrlKeyup.prevented, true);
  assert.deepEqual(harness.queuedInput, []);

  assert.equal(protocol.handleKeyboardEvent(nextKeydown), false);
  assert.deepEqual(harness.queuedInput, ['\x1b[65;30;97;1;0;1_']);
});

test('handleKeyboardEvent allows repeat Ctrl+V keydowns while Ctrl is still held in win32-input-mode', async () => {
  const { harness, protocol } = createWin32ProtocolHarness();

  const firstPasteKeydown = createKeyboardEvent('v', { code: 'KeyV', ctrlKey: true });
  const firstVKeyup = createKeyboardEvent('v', { code: 'KeyV', ctrlKey: true, type: 'keyup' });
  const secondPasteKeydown = createKeyboardEvent('v', { code: 'KeyV', ctrlKey: true });

  assert.equal(protocol.handleKeyboardEvent(firstPasteKeydown), false);
  await Promise.resolve();
  assert.deepEqual(harness.pastedTexts, ['clipboard text']);

  // The trailing `v` keyup (with Ctrl still held) is still suppressed so it does not
  // leak into the PTY as a stray win32 KEY_EVENT_RECORD.
  assert.equal(protocol.handleKeyboardEvent(firstVKeyup), false);
  assert.equal(firstVKeyup.prevented, true);
  assert.deepEqual(harness.queuedInput, []);

  // A fresh Ctrl+V keydown while Ctrl is still held must trigger another paste so
  // users can paste repeatedly without releasing Ctrl between presses.
  assert.equal(protocol.handleKeyboardEvent(secondPasteKeydown), false);
  await Promise.resolve();
  assert.deepEqual(harness.pastedTexts, ['clipboard text', 'clipboard text']);
});

test('handleKeyboardEvent allows repeat Ctrl+C keydowns while Ctrl is still held in win32-input-mode', async () => {
  let selectionText = 'first selection';
  const harness = createProtocolHarness();
  const protocol = new EnhancedKeyboardProtocol(
    {
      queueInput(data) {
        harness.operations.push(`queue:${data}`);
        harness.queuedInput.push(data);
      },
      flushPendingInput() {
        harness.operations.push('flush');
      },
      writeBinary(data) {
        harness.operations.push('binary');
        harness.binaryWrites.push(data);
      },
      hasSelection() {
        return selectionText.length > 0;
      },
      getSelection() {
        return selectionText;
      },
      clearSelection() {
        selectionText = '';
      },
      async readClipboardText() {
        return 'clipboard text';
      },
      async writeClipboardText(text) {
        harness.clipboardWrites.push(text);
      },
      insertText(text) {
        harness.operations.push(`insert:${text}`);
        harness.insertedTexts.push(text);
      },
      pasteText(text) {
        harness.operations.push(`paste:${text}`);
        harness.pastedTexts.push(text);
      },
    },
    () => ({ shiftEnterMode: 'win32-input-mode' })
  );

  const firstCopyKeydown = createKeyboardEvent('c', { code: 'KeyC', ctrlKey: true });
  const firstCKeyup = createKeyboardEvent('c', { code: 'KeyC', ctrlKey: true, type: 'keyup' });
  const secondCopyKeydown = createKeyboardEvent('c', { code: 'KeyC', ctrlKey: true });

  assert.equal(protocol.handleKeyboardEvent(firstCopyKeydown), false);
  await Promise.resolve();
  assert.deepEqual(harness.clipboardWrites, ['first selection']);

  // The trailing `c` keyup (with Ctrl still held) stays suppressed.
  assert.equal(protocol.handleKeyboardEvent(firstCKeyup), false);
  assert.equal(firstCKeyup.prevented, true);
  assert.deepEqual(harness.queuedInput, []);

  // The first copy cleared the selection, so a fresh Ctrl+C now falls through to the
  // win32 encoding path (i.e. interrupt). Either way it must NOT be silently
  // swallowed by the shortcut suppression flag.
  selectionText = 'second selection';
  assert.equal(protocol.handleKeyboardEvent(secondCopyKeydown), false);
  await Promise.resolve();
  assert.deepEqual(harness.clipboardWrites, ['first selection', 'second selection']);
});

test('handleData and handleBinary use the extracted input pipeline callbacks', () => {
  let flushCount = 0;
  const harness = createProtocolHarness({
    flushPendingInput() {
      flushCount += 1;
    },
  });

  harness.protocol.handleData('hello');
  harness.protocol.handleBinary('QUI=');

  assert.deepEqual(harness.queuedInput, ['hello']);
  assert.equal(flushCount, 1);
  assert.equal(harness.binaryWrites.length, 1);
  assert.deepEqual(Array.from(harness.binaryWrites[0]), [65, 66]);
});

test('decodeBinaryInput falls back to base64 decoding that matches xterm binary payloads', () => {
  const decoded = decodeBinaryInput('SGVsbG8=');
  assert.equal(new TextDecoder().decode(decoded), 'Hello');
});

test('formatPastedTerminalText wraps content only when bracketed paste mode is enabled', () => {
  assert.equal(formatPastedTerminalText('line 1\nline 2', false), 'line 1\nline 2');
  assert.equal(
    formatPastedTerminalText('line 1\nline 2', true),
    '\x1b[200~line 1\nline 2\x1b[201~'
  );
});

test('hasNonTextOnlyClipboardFormats distinguishes image/file-only payloads from text and rich-text copies', () => {
  assert.equal(hasNonTextOnlyClipboardFormats(['text/plain']), false);
  assert.equal(hasNonTextOnlyClipboardFormats(['text/plain', 'text/html']), false);
  assert.equal(hasNonTextOnlyClipboardFormats(['image/png']), true);
  assert.equal(hasNonTextOnlyClipboardFormats(['image/png', 'text/html']), true);
  assert.equal(
    hasNonTextOnlyClipboardFormats(['text/plain', 'text/html', 'image/png'], {
      readPlainText: () => 'cell-1\tcell-2',
    }),
    false,
  );
  assert.equal(
    hasNonTextOnlyClipboardFormats(['text/plain', 'image/png'], {
      readPlainText: () => '',
    }),
    true,
  );
  assert.equal(
    hasNonTextOnlyClipboardFormats([], {
      hasNativeFilePayload: () => true,
    }),
    true,
  );
  assert.equal(hasNonTextOnlyClipboardFormats([]), false);
  assert.equal(
    hasNonTextOnlyClipboardItems([{ types: ['image/png'] }]),
    true,
  );
  assert.equal(
    hasNonTextOnlyClipboardItems([{ types: ['text/plain', 'image/png'] }]),
    false,
  );
});

test('evaluateKeyboardDecision resolves Greek and Cyrillic copy/paste shortcuts across keyboard modes', () => {
  const greekCtrlC = createKeyboardEvent('ψ', { code: 'KeyC', ctrlKey: true });
  const greekCtrlShiftC = createKeyboardEvent('Ψ', { code: 'KeyC', ctrlKey: true, shiftKey: true });
  const cyrillicCtrlC = createKeyboardEvent('с', { code: 'KeyC', ctrlKey: true });
  const greekCtrlV = createKeyboardEvent('ω', { code: 'KeyV', ctrlKey: true });
  const greekCtrlShiftV = createKeyboardEvent('Ω', { code: 'KeyV', ctrlKey: true, shiftKey: true });
  const cyrillicCtrlV = createKeyboardEvent('м', { code: 'KeyV', ctrlKey: true });

  // Copy works on Greek/Cyrillic with selection for both Ctrl+C and Ctrl+Shift+C.
  assert.deepEqual(evaluateKeyboardDecision(greekCtrlC, { hasSelection: true }), { type: 'copy-selection' });
  assert.deepEqual(evaluateKeyboardDecision(greekCtrlShiftC, { hasSelection: true }), { type: 'copy-selection' });
  assert.deepEqual(evaluateKeyboardDecision(cyrillicCtrlC, { hasSelection: true }), { type: 'copy-selection' });
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlC, { hasSelection: true, shiftEnterMode: 'win32-input-mode' }),
    { type: 'copy-selection' },
  );

  // Plain Ctrl+C without selection stays on xterm default SIGINT path even in modifyOtherKeys.
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlC, { hasSelection: false, extendedKeyboardMode: 'modifyOtherKeys' }),
    { type: 'allow-default' },
  );

  // Ctrl+Shift+C without selection encodes modifyOtherKeys with Latin 'C' (67), not Greek 'Ψ'.
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlShiftC, { hasSelection: false, extendedKeyboardMode: 'modifyOtherKeys' }),
    { type: 'send-input', data: '\x1b[27;6;67~' },
  );

  // Ctrl+Shift+V always pastes text across layouts and modes, even when clipboard has an image.
  assert.deepEqual(
    evaluateKeyboardDecision(createKeyboardEvent('V', { code: 'KeyV', ctrlKey: true, shiftKey: true }), {
      hasSelection: false,
      hasNonTextClipboard: true,
      extendedKeyboardMode: 'modifyOtherKeys',
    }),
    { type: 'paste-from-clipboard' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlShiftV, {
      hasSelection: false,
      hasNonTextClipboard: true,
      extendedKeyboardMode: 'modifyOtherKeys',
    }),
    { type: 'paste-from-clipboard' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlShiftV, {
      hasSelection: false,
      hasNonTextClipboard: true,
      shiftEnterMode: 'win32-input-mode',
    }),
    { type: 'paste-from-clipboard' },
  );

  // Plain Ctrl+V pastes text when clipboard holds text on Greek/Cyrillic layouts.
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlV, { hasSelection: false, hasNonTextClipboard: false }),
    { type: 'paste-from-clipboard' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(cyrillicCtrlV, { hasSelection: false, hasNonTextClipboard: false }),
    { type: 'paste-from-clipboard' },
  );

  // Plain Ctrl+V passes through to the terminal when clipboard holds non-text image/file content.
  const englishCtrlV = createKeyboardEvent('v', { code: 'KeyV', ctrlKey: true });
  assert.deepEqual(
    evaluateKeyboardDecision(englishCtrlV, { hasSelection: false, hasNonTextClipboard: true }),
    { type: 'allow-default' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlV, { hasSelection: false, hasNonTextClipboard: true }),
    { type: 'allow-default' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(englishCtrlV, {
      hasSelection: false,
      hasNonTextClipboard: true,
      extendedKeyboardMode: 'modifyOtherKeys',
    }),
    { type: 'send-input', data: '\x1b[27;5;118~' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlV, {
      hasSelection: false,
      hasNonTextClipboard: true,
      extendedKeyboardMode: 'modifyOtherKeys',
    }),
    { type: 'send-input', data: '\x1b[27;5;118~' },
  );
  assert.deepEqual(
    evaluateKeyboardDecision(greekCtrlV, {
      hasSelection: false,
      hasNonTextClipboard: true,
      shiftEnterMode: 'win32-input-mode',
    }),
    { type: 'send-input', data: '\x1b[86;47;0;1;8;1_' },
  );
});

test('evaluateKeyboardDecision allows Korean Ctrl+C/V shortcuts while preserving unmodified Hangul IME handling', () => {
  const koreanCtrlC = createKeyboardEvent('ㅊ', { code: 'KeyC', ctrlKey: true });
  const koreanCtrlV = createKeyboardEvent('ㅍ', { code: 'KeyV', ctrlKey: true });
  const bareHangul = createKeyboardEvent('ㄱ', { code: 'KeyR' });

  assert.deepEqual(evaluateKeyboardDecision(koreanCtrlC, { hasSelection: true }), { type: 'copy-selection' });
  assert.deepEqual(evaluateKeyboardDecision(koreanCtrlV, { hasSelection: false }), { type: 'paste-from-clipboard' });
  assert.deepEqual(
    evaluateKeyboardDecision(bareHangul, { hasSelection: false, shiftEnterMode: 'win32-input-mode' }),
    { type: 'allow-default' },
  );
});

test('evaluateKeyboardDecision does not hijack AltGraph chords on KeyC or KeyV as copy or paste', () => {
  const altGrC = createKeyboardEvent('ć', {
    code: 'KeyC',
    ctrlKey: true,
    altKey: true,
    getModifierState: (modifier) => modifier === 'AltGraph',
  });
  const altGrV = createKeyboardEvent('@', {
    code: 'KeyV',
    ctrlKey: true,
    altKey: true,
    getModifierState: (modifier) => modifier === 'AltGraph',
  });

  assert.deepEqual(evaluateKeyboardDecision(altGrC, { hasSelection: true }), { type: 'allow-default' });
  assert.deepEqual(evaluateKeyboardDecision(altGrV, { hasSelection: false }), { type: 'allow-default' });
});

test('handleKeyboardEvent falls back to Ctrl+V terminal input when async clipboard read finds an image and no text', async () => {
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  const defaultHarness = createProtocolHarness({
    async readClipboardText() {
      return '';
    },
    async hasNonTextClipboardAsync() {
      return true;
    },
  });
  const greekCtrlV = createKeyboardEvent('ω', { code: 'KeyV', ctrlKey: true });
  assert.equal(defaultHarness.protocol.handleKeyboardEvent(greekCtrlV), false);
  await flush();
  assert.deepEqual(defaultHarness.pastedTexts, []);
  assert.deepEqual(defaultHarness.queuedInput, ['\x16']);

  const extendedHarness = createProtocolHarness(
    {
      async readClipboardText() {
        return '';
      },
      async hasNonTextClipboardAsync() {
        return true;
      },
    },
    { extendedKeyboardMode: 'modifyOtherKeys' },
  );
  assert.equal(extendedHarness.protocol.handleKeyboardEvent(greekCtrlV), false);
  await flush();
  assert.deepEqual(extendedHarness.queuedInput, ['\x1b[27;5;118~']);

  const win32Harness = createProtocolHarness(
    {
      async readClipboardText() {
        return '';
      },
      async hasNonTextClipboardAsync() {
        return true;
      },
    },
    { shiftEnterMode: 'win32-input-mode' },
  );
  assert.equal(win32Harness.protocol.handleKeyboardEvent(greekCtrlV), false);
  await flush();
  assert.deepEqual(win32Harness.queuedInput, ['\x1b[86;47;0;1;8;1_\x1b[86;47;0;0;8;1_']);

  // Empty clipboard (no text and no image) must not inject a stray ^V.
  const emptyHarness = createProtocolHarness({
    async readClipboardText() {
      return '';
    },
    async hasNonTextClipboardAsync() {
      return false;
    },
  });
  assert.equal(emptyHarness.protocol.handleKeyboardEvent(greekCtrlV), false);
  await flush();
  assert.deepEqual(emptyHarness.queuedInput, []);

  // Ctrl+Shift+V is explicit text paste and never sends a raw Ctrl+V fallback.
  const shiftPasteHarness = createProtocolHarness({
    async readClipboardText() {
      return '';
    },
    async hasNonTextClipboardAsync() {
      return true;
    },
  });
  const greekCtrlShiftV = createKeyboardEvent('Ω', { code: 'KeyV', ctrlKey: true, shiftKey: true });
  assert.equal(shiftPasteHarness.protocol.handleKeyboardEvent(greekCtrlShiftV), false);
  await flush();
  assert.deepEqual(shiftPasteHarness.queuedInput, []);
});
