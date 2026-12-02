const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { splitJsonObjects } = require('../out/test/events/jsonStream.js');
const { EventFilter } = require('../out/test/events/filter.js');
const { trimEvents, serializeEvents, isOlderThan, formatBytes } = require('../out/test/events/retention.js');
const { formatEvent } = require('../out/test/notify/format.js');
const { buildHookCommand, splitEventFile } = require('../out/test/install/hookCommand.js');
const { normalizeLanguage, translate, formatMessage } = require('../out/test/i18n.js');
const { initL10n, setLanguage, t } = require('../out/test/l10n.js');

const NONCE = '0123456789abcdef0123456789abcdef';

function event(overrides) {
  return {
    receivedAt: Date.now(),
    source: 'test',
    hookEventName: 'Stop',
    sessionId: 'session-1',
    cwd: '/home/me/project',
    raw: {},
    ...overrides,
  };
}

test('splitJsonObjects parses concatenated values and keeps the partial tail', () => {
  const text = '{"a":1}{"b":{"c":"}"}}{"d":';
  const { values, rest } = splitJsonObjects(text);
  assert.deepEqual(values, [{ a: 1 }, { b: { c: '}' } }]);
  assert.equal(rest, '{"d":');
});

test('splitJsonObjects handles escaped quotes, newlines and BOM-free whitespace', () => {
  const value = { message: 'quote " and slash \\ inside', nested: { ok: true } };
  const text = `\n  ${JSON.stringify(value)}  \n`;
  const { values, rest } = splitJsonObjects(text);
  assert.deepEqual(values, [value]);
  assert.equal(rest, '');
});

test('splitJsonObjects ignores malformed complete values but keeps scanning', () => {
  const { values } = splitJsonObjects('{"broken": }{"ok":1}');
  assert.deepEqual(values, [{ ok: 1 }]);
});

test('filter applies per-event toggles and cooldown', () => {
  let now = 1000;
  const filter = new EventFilter(
    {
      cooldownMs: 3000,
      notifyOnStop: true,
      notifyOnPermission: true,
      notifyOnNotification: true,
      notifyOnElicitation: true,
    },
    () => now,
  );

  assert.equal(filter.accept(event()), true);
  now += 100;
  assert.equal(filter.accept(event()), false, 'cooldown suppresses the second toast');
  now += 3000;
  assert.equal(filter.accept(event()), true);
});

test('filter suppresses Stop right after an Elicitation for the same session', () => {
  let now = 1000;
  const filter = new EventFilter(
    {
      cooldownMs: 0,
      notifyOnStop: true,
      notifyOnPermission: true,
      notifyOnNotification: true,
      notifyOnElicitation: true,
    },
    () => now,
  );

  assert.equal(filter.accept(event({ hookEventName: 'Elicitation' })), true);
  now += 500;
  assert.equal(filter.accept(event({ hookEventName: 'Stop' })), false);

  now += 25000;
  assert.equal(filter.accept(event({ hookEventName: 'Stop' })), true);
});

test('filter suppresses the permission Notification that follows a PermissionRequest', () => {
  let now = 1000;
  const filter = new EventFilter(
    {
      cooldownMs: 0,
      notifyOnStop: true,
      notifyOnPermission: true,
      notifyOnNotification: true,
      notifyOnElicitation: true,
    },
    () => now,
  );

  assert.equal(filter.accept(event({ hookEventName: 'PermissionRequest', toolName: 'Bash' })), true);
  now += 1000;
  assert.equal(
    filter.accept(event({ hookEventName: 'Notification', message: 'Claude needs your permission to use Bash' })),
    false,
  );
  now += 25000;
  assert.equal(
    filter.accept(event({ hookEventName: 'Notification', message: 'Claude is waiting for your input' })),
    true,
  );
});

test('filter suppresses permission notifications by message within the session window', () => {
  let now = 1000;
  const filter = new EventFilter(
    {
      cooldownMs: 0,
      notifyOnStop: true,
      notifyOnPermission: true,
      notifyOnNotification: true,
      notifyOnElicitation: true,
    },
    () => now,
  );

  assert.equal(filter.accept(event({ hookEventName: 'PermissionRequest', toolName: 'Bash' })), true);
  now += 60000;
  assert.equal(
    filter.accept(event({ hookEventName: 'Notification', message: 'Claude needs your permission to use Edit' })),
    false,
  );
  now += 1000;
  assert.equal(
    filter.accept(event({ hookEventName: 'Notification', message: 'Claude is waiting for your input' })),
    true,
  );
});

test('filter respects event toggles', () => {
  const filter = new EventFilter(
    {
      cooldownMs: 0,
      notifyOnStop: false,
      notifyOnPermission: true,
      notifyOnNotification: false,
      notifyOnElicitation: true,
    },
    () => 1,
  );
  assert.equal(filter.accept(event({ hookEventName: 'Stop' })), false);
  assert.equal(filter.accept(event({ hookEventName: 'Notification' })), false);
  assert.equal(filter.accept(event({ hookEventName: 'PermissionRequest', toolName: 'Bash' })), true);
});

test('formatEvent builds human-readable content', () => {
  assert.deepEqual(formatEvent(event()), {
    title: 'Claude finished a task',
    body: 'project · Waiting for your next instruction',
  });
  assert.deepEqual(formatEvent(event({ hookEventName: 'PermissionRequest', toolName: 'Bash' })), {
    title: 'Claude needs permission',
    body: 'Tool: Bash · project',
  });
  assert.deepEqual(
    formatEvent(event({ hookEventName: 'Notification', message: 'Claude needs your permission to use Bash' })),
    { title: 'Claude notification', body: 'Claude needs your permission to use Bash' },
  );
  assert.deepEqual(
    formatEvent(event({ hookEventName: 'Elicitation', message: 'Choose A or B' })),
    { title: 'Claude needs your answer', body: 'project · Choose A or B · Return to Claude to answer' },
  );
  assert.equal(formatEvent(event({ hookEventName: 'SubagentStop' })), undefined);
});

test('buildHookCommand produces a bash command with marker, nonce and event', () => {
  const command = buildHookCommand({
    eventFile: '.claude/notify/events.jsonl',
    nonce: NONCE,
    shell: 'bash',
    eventName: 'Stop',
  });
  assert.match(command, /AGENT_NOTIFY_HOOK_V1/);
  assert.match(command, new RegExp(NONCE));
  assert.match(command, /"event":"Stop"/);
  assert.match(command, /\.claude\/notify\/events\.jsonl/);
  assert.match(command, /cat/);
});

test('buildHookCommand validates paths and nonce', () => {
  const base = { nonce: NONCE, shell: 'bash', eventName: 'Stop' };
  assert.throws(() => buildHookCommand({ ...base, eventFile: '/etc/passwd' }));
  assert.throws(() => buildHookCommand({ ...base, eventFile: '../outside/events.jsonl' }));
  assert.throws(() => buildHookCommand({ ...base, eventFile: 'a b/events.jsonl' }));
  assert.throws(() => buildHookCommand({ eventFile: 'a/events.jsonl', nonce: 'zz', shell: 'bash', eventName: 'Stop' }));
});

test('splitEventFile splits directory and file', () => {
  assert.deepEqual(splitEventFile('.claude/notify/events.jsonl'), { dir: '.claude/notify', file: 'events.jsonl' });
  assert.deepEqual(splitEventFile('events.jsonl'), { dir: '.', file: 'events.jsonl' });
});

test('trimEvents keeps the newest N values and disables at 0', () => {
  const values = [1, 2, 3, 4, 5];
  assert.deepEqual(trimEvents(values, 2), [4, 5]);
  assert.deepEqual(trimEvents(values, 5), values);
  assert.deepEqual(trimEvents(values, 0), values);
  assert.deepEqual(trimEvents(values, -1), values);
});

test('serializeEvents round-trips through the JSON stream parser', () => {
  const values = [{ a: 1 }, { b: 'two\nlines' }, { c: { d: true } }];
  const text = serializeEvents(values);
  assert.equal(splitJsonObjects(text).values.length, 3);
  assert.deepEqual(splitJsonObjects(text).values, values);
  assert.equal(serializeEvents([]), '');
});

test('isOlderThan respects days and the disabled value', () => {
  const now = 10 * 24 * 60 * 60 * 1000;
  assert.equal(isOlderThan(now - 8 * 24 * 60 * 60 * 1000, now, 7), true);
  assert.equal(isOlderThan(now - 6 * 24 * 60 * 60 * 1000, now, 7), false);
  assert.equal(isOlderThan(0, now, 0), false);
});

test('formatBytes renders readable sizes', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB');
});

test('generated bash command writes a wrapper with the hook payload', (t) => {
  const probe = spawnSync('bash', ['--version'], { encoding: 'utf8' });
  if (probe.status !== 0) {
    t.skip('bash is not available');
    return;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-notify-'));
  const command = buildHookCommand({
    eventFile: '.claude/notify/events.jsonl',
    nonce: NONCE,
    shell: 'bash',
    eventName: 'PermissionRequest',
  });
  const payload = { hook_event_name: 'PermissionRequest', session_id: 's1', tool_name: 'Bash' };
  const result = spawnSync('bash', ['-c', command], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  });
  assert.equal(result.status, 0, result.stderr);

  const written = fs.readFileSync(path.join(dir, '.claude', 'notify', 'events.jsonl'), 'utf8');
  const { values } = splitJsonObjects(written);
  assert.equal(values.length, 1);
  assert.equal(values[0].alert, 1);
  assert.equal(values[0].nonce, NONCE);
  assert.equal(values[0].event, 'PermissionRequest');
  assert.deepEqual(values[0].payload, payload);
});

test('i18n normalizes language codes', () => {
  assert.equal(normalizeLanguage('zh-cn'), 'zh-cn');
  assert.equal(normalizeLanguage('zh-TW'), 'zh-cn');
  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage(undefined), 'en');
});

test('i18n translates placeholders and falls back to English', () => {
  const catalog = { 'Hello {0}': '你好 {0}' };
  assert.equal(translate('Hello {0}', ['world'], 'zh-cn', catalog), '你好 world');
  assert.equal(translate('Missing {0}', ['x'], 'zh-cn', catalog), 'Missing x');
  assert.equal(translate('Hello {0}', ['world'], 'en', catalog), 'Hello world');
  assert.equal(formatMessage('{0} / {1}', ['a', 'b']), 'a / b');
  assert.equal(formatMessage('{0} / {1}', ['a']), 'a / {1}');
});

test('l10n loads the Chinese catalog and switches at runtime', () => {
  initL10n(path.join(__dirname, '..'), 'zh-cn');
  assert.equal(t('Claude finished a task'), 'Claude 完成任务');
  assert.equal(
    t('Agent Notify: enabled\nClick to disable notifications'),
    'Agent Notify: 已开启\n点击关闭通知',
  );
  assert.equal(
    t('[event] ignored: nonce mismatch or unknown format'),
    '[event] 忽略事件：nonce 不匹配或格式未知',
  );
  setLanguage('en');
  assert.equal(t('Claude finished a task'), 'Claude finished a task');
});
