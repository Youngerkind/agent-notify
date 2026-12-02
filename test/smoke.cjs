/**
 * End-to-end smoke test without VS Code:
 * - stubs the `vscode` API with a real file system,
 * - activates the bundled extension with a pre-filled event log,
 * - verifies auto-trim, event processing, forged-event rejection and the
 *   manual clear command.
 */
const Module = require('node:module');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const logLines = [];
const disposables = [];
const globalState = new Map();
const commands = new Map();
const NONCE = 'a'.repeat(32);

function disposable() {
  const d = { dispose() {} };
  disposables.push(d);
  return d;
}

function makeUri(p) {
  return {
    scheme: 'file',
    authority: '',
    path: p,
    fsPath: p,
    toString() {
      return `file://${this.path}`;
    },
  };
}

function joinPath(base, ...parts) {
  const joined = path.join(base.path || '', ...parts).replace(/\\/g, '/');
  return makeUri(joined);
}

const folderPath = process.env.AGENT_NOTIFY_SMOKE_DIR || path.join(os.tmpdir(), 'agent-notify-smoke-workspace');
const folderUri = makeUri(folderPath);

const fakeVscode = {
  StatusBarAlignment: { Right: 2 },
  ViewColumn: { Beside: -2 },
  FileType: { File: 1, Directory: 2 },
  l10n: {
    t: (message, ...args) =>
      String(message).replace(/\{(\d+)\}/g, (_match, index) => String(args[Number(index)] ?? '')),
  },
  Uri: {
    joinPath,
    file: (p) => makeUri(p),
  },
  window: {
    state: { focused: true },
    createOutputChannel: () => ({
      appendLine: (line) => logLines.push(line),
      show() {},
      dispose() {},
    }),
    createStatusBarItem: () => ({ text: '', tooltip: '', command: '', show() {}, dispose() {} }),
    onDidChangeWindowState: () => disposable(),
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => 'Clear',
    showErrorMessage: async () => undefined,
    showQuickPick: async () => undefined,
    showTextDocument: async () => undefined,
    setStatusBarMessage: () => disposable(),
  },
  workspace: {
    isTrusted: true,
    workspaceFolders: [{ uri: folderUri, name: 'smoke', index: 0 }],
    getConfiguration: () => ({
      get: (_key, fallback) => fallback,
      inspect: () => ({ defaultValue: undefined }),
      update: async () => undefined,
    }),
    onDidChangeWorkspaceFolders: () => disposable(),
    onDidChangeConfiguration: () => disposable(),
    openTextDocument: async () => ({}),
    fs: {
      stat: async (uri) => {
        const stat = await fsp.stat(uri.path);
        return {
          type: stat.isDirectory() ? 2 : 1,
          size: stat.size,
          ctime: stat.ctimeMs,
          mtime: stat.mtimeMs,
        };
      },
      readFile: async (uri) => new Uint8Array(await fsp.readFile(uri.path)),
      writeFile: async (uri, data) => fsp.writeFile(uri.path, data),
      createDirectory: async (uri) => fsp.mkdir(uri.path, { recursive: true }),
    },
  },
  commands: {
    registerCommand: (id, handler) => {
      commands.set(id, handler);
      return disposable();
    },
  },
  env: { remoteName: undefined },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, ...rest) {
  if (request === 'vscode') return fakeVscode;
  return originalLoad.call(this, request, ...rest);
};

const extension = require('../out/extension.js');
const { splitJsonObjects } = require('../out/test/events/jsonStream.js');

(async () => {
  await fsp.rm(folderPath, { recursive: true, force: true });
  const eventDir = path.join(folderPath, '.claude', 'notify');
  await fsp.mkdir(eventDir, { recursive: true });
  const eventFile = path.join(eventDir, 'events.jsonl');

  // Pre-fill more events than the default 300 line limit.
  const seeded = Array.from({ length: 350 }, (_, i) =>
    JSON.stringify({
      alert: 1,
      nonce: NONCE,
      event: 'Stop',
      payload: { hook_event_name: 'Stop', session_id: 'seed', cwd: folderPath, i },
    }),
  ).join('\n');
  await fsp.writeFile(eventFile, `${seeded}\n`);

  const context = {
    subscriptions: [],
    extensionUri: makeUri(path.join(__dirname, '..')),
    globalState: {
      get: (key) => globalState.get(key),
      update: async (key, value) => {
        globalState.set(key, value);
      },
    },
  };
  globalState.set('claudeAlert.nonce', NONCE);

  extension.activate(context);
  assert.ok(context.subscriptions.length > 0, 'activate should register disposables');
  assert.equal(globalState.get('agentNotify.nonce'), NONCE, 'legacy nonce should migrate to the new key');
  assert.ok(commands.get('agentNotify.clearEventLog'), 'new command id should be registered');
  assert.ok(commands.get('claudeAlert.clearEventLog'), 'legacy command id should remain as an alias');
  assert.ok(commands.get('agentNotify.switchLanguage'), 'switchLanguage should be registered');

  // Activation runs maintenance before the reader starts.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const trimmed = splitJsonObjects(await fsp.readFile(eventFile, 'utf8')).values;
  assert.equal(trimmed.length, 300, 'log should be trimmed to the configured 300 events');
  assert.equal(trimmed[0].payload.i, 50, 'the oldest 50 events should be dropped');
  assert.equal(trimmed[299].payload.i, 349, 'the newest event should be kept');
  assert.ok(logLines.some((line) => line.includes('kept the newest 300 of 350 events')), 'trim should be logged');

  // A new event is still processed after the trim.
  await fsp.appendFile(
    eventFile,
    `${JSON.stringify({
      alert: 1,
      nonce: NONCE,
      event: 'Stop',
      payload: { hook_event_name: 'Stop', session_id: 'live-session', cwd: folderPath },
    })}\n`,
  );
  await new Promise((resolve) => setTimeout(resolve, 2200));
  assert.ok(
    logLines.some((line) => line.includes('session=live-session') && line.includes('Claude finished a task')),
    `live event should be processed; log was:\n${logLines.join('\n')}`,
  );

  // Forged events are rejected.
  const beforeForged = logLines.length;
  await fsp.appendFile(
    eventFile,
    `${JSON.stringify({ alert: 1, nonce: 'f'.repeat(32), event: 'Stop', payload: { session_id: 'forged' } })}\n`,
  );
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.ok(
    logLines.slice(beforeForged).some((line) => line.includes('nonce mismatch')),
    'forged events should be rejected',
  );

  // Manual clear command.
  const clear = commands.get('agentNotify.clearEventLog');
  assert.ok(clear, 'clearEventLog command should be registered');
  await clear();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const afterClear = await fsp.stat(eventFile);
  assert.equal(afterClear.size, 0, 'clear command should empty the event file');
  assert.ok(logLines.some((line) => line.includes('[clear]')), 'clear should be logged');

  for (const item of context.subscriptions) {
    if (item && typeof item.dispose === 'function') item.dispose();
  }
  extension.deactivate();

  console.log(`smoke ok (${context.subscriptions.length} subscriptions, ${logLines.length} log lines)`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
