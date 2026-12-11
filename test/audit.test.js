import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { auditEnv, parseEnv } from '../src/audit.js';

const cli = fileURLToPath(new URL('../bin/env-audit.js', import.meta.url));
const values = parsed => Object.fromEntries([...parsed.entries].map(([key, entry]) => [key, entry.value]));

test('parses BOM, CRLF, comments, export and whitespace', () => {
  const parsed = parseEnv('\uFEFF# app\r\n\r\n export PORT = 3000 # local\r\nNAME = Demo\r\n');
  assert.deepEqual(values(parsed), { PORT: '3000', NAME: 'Demo' });
  assert.deepEqual(parsed.issues, []);
});

test('keeps hashes and spaces inside quotes, strips unquoted comments', () => {
  const parsed = parseEnv('A=" a#b " # comment\nB=hello#comment\nC=\'literal # text\'\nD=https://example.com?a=b');
  assert.deepEqual(values(parsed), { A: ' a#b ', B: 'hello', C: 'literal # text', D: 'https://example.com?a=b' });
  assert.deepEqual(parsed.issues, []);
});

test('decodes common double-quote escapes and keeps single quotes literal', () => {
  const parsed = parseEnv(String.raw`A="line\nnext\t\"quoted\"\\"
B='literal\n'
C="unknown\q"`);
  assert.equal(parsed.entries.get('A').value, 'line\nnext\t"quoted"\\');
  assert.equal(parsed.entries.get('B').value, String.raw`literal\n`);
  assert.equal(parsed.entries.get('C').value, String.raw`unknown\q`);
  assert.deepEqual(parsed.issues, []);
});

test('reports duplicate declarations with their line and uses last value', () => {
  const parsed = parseEnv('KEY=first\nKEY=last');
  assert.equal(parsed.entries.get('KEY').value, 'last');
  assert.deepEqual(parsed.issues, [{ type: 'duplicate-key', key: 'KEY', line: 2 }]);
});

test('invalid syntax reports line numbers without including source or values', () => {
  const parsed = parseEnv('not-a-key=SECRET_A\nNO_EQUALS_SECRET\nB=\'SECRET_C\' trailing\nC="SECRET_D"tail\nA="SECRET_B');
  assert.equal(parsed.issues.length, 5);
  assert.deepEqual(parsed.issues.map(issue => issue.line), [1, 2, 3, 4, 5]);
  assert.doesNotMatch(JSON.stringify(parsed.issues), /SECRET/);
});

test('unterminated quotes stop parsing before multiline value content can become reportable keys', () => {
  for (const quote of ['"', "'"]) {
    const parsed = parseEnv(`BEFORE=ok\nTOKEN=${quote}first-secret\nSECRET_CONTENT=second-secret\n${quote}\nAFTER=ok`);
    assert.deepEqual(values(parsed), { BEFORE: 'ok' });
    assert.deepEqual(parsed.issues, [{ type: 'invalid-syntax', line: 2 }]);
    const report = auditEnv('TOKEN=', `TOKEN=${quote}first-secret\nSECRET_CONTENT=second-secret\n${quote}`);
    assert.doesNotMatch(JSON.stringify(report), /SECRET_CONTENT|first-secret|second-secret/);
  }
});

test('finds missing keys, blank required values, extras and duplicates in both sources', () => {
  const report = auditEnv('A=\nB=example\nC=\nA=again', 'A="  "\nC=ok\nEXTRA=secret\nC=last');
  assert.equal(report.ok, false);
  assert.equal(report.expectedKeys, 3);
  assert.equal(report.actualKeys, 3);
  assert.deepEqual(report.issues, [
    { source: 'example', type: 'duplicate-key', key: 'A', line: 4 },
    { source: 'env', type: 'duplicate-key', key: 'C', line: 4 },
    { source: 'env', type: 'empty-value', key: 'A', line: 1 },
    { source: 'env', type: 'missing-key', key: 'B' },
    { source: 'env', type: 'extra-key', key: 'EXTRA', line: 3 },
  ]);
});

test('permits extra keys only when requested and still checks required keys', () => {
  assert.equal(auditEnv('A=', 'A=ok\nEXTRA=ok', { allowExtra: true }).ok, true);
  assert.deepEqual(auditEnv('A=', 'EXTRA=ok', { allowExtra: true }).issues, [
    { source: 'env', type: 'missing-key', key: 'A' },
  ]);
});

test('does not expand variables or compare real values against sample values', () => {
  assert.equal(auditEnv('PORT=3000\nHOST=example.com', 'PORT=9000\nHOST=${OTHER_HOST}').ok, true);
});

test('counts empty and whitespace-only quoted values as empty', () => {
  for (const input of ['A=', 'A= # comment', 'A=""', "A='   '", 'A="\\n\\t"']) {
    assert.equal(auditEnv('A=', input).issues[0].type, 'empty-value');
  }
});

async function fixture(t, example, env) {
  const directory = await mkdtemp(join(tmpdir(), 'env-audit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  if (example !== null) await writeFile(join(directory, '.env.example'), example);
  if (env !== null) await writeFile(join(directory, '.env'), env);
  return directory;
}

function run(directory, args = []) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8' });
}

test('CLI checks default files and succeeds without printing values', async t => {
  const directory = await fixture(t, 'TOKEN=', 'TOKEN=unique-secret-value');
  const result = run(directory);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Clean: 1 required keys checked/);
  assert.doesNotMatch(result.stdout + result.stderr, /unique-secret-value/);
});

test('CLI JSON exposes actionable metadata and exit 1 for findings', async t => {
  const directory = await fixture(t, 'TOKEN=sample-secret\nREQUIRED=', 'TOKEN=unique-secret-value\nEXTRA=another-secret');
  const result = run(directory, ['--json']);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.issues.map(issue => issue.type), ['missing-key', 'extra-key']);
  assert.doesNotMatch(result.stdout + result.stderr, /sample-secret|unique-secret-value|another-secret/);
});

test('CLI reports malformed source without exposing its contents', async t => {
  const directory = await fixture(t, 'TOKEN=', 'TOKEN="unterminated-secret-value');
  for (const args of [[], ['--json']]) {
    const result = run(directory, args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /invalid-syntax/);
    assert.doesNotMatch(result.stdout + result.stderr, /unterminated-secret-value/);
  }
});

test('CLI does not report key-shaped secret content inside unsupported multiline values', async t => {
  const directory = await fixture(t, 'TOKEN=', 'TOKEN="first-secret\nSECRET_CONTENT=second-secret\n"');
  for (const args of [[], ['--json']]) {
    const result = run(directory, args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /invalid-syntax/);
    assert.doesNotMatch(result.stdout + result.stderr, /SECRET_CONTENT|first-secret|second-secret/);
  }
});

test('CLI accepts explicit paths, equals syntax and allow-extra', async t => {
  const directory = await fixture(t, 'A=', 'A=ok\nB=ok');
  const result = run(directory, ['--example=.env.example', '--env', '.env', '--allow-extra', '--json']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).ok, true);
});

test('CLI exits 2 for missing files and keeps their paths out of output', async t => {
  const directory = await fixture(t, 'A=', null);
  const result = run(directory, ['--env', 'sensitive-path-name.env', '--json']);
  assert.equal(result.status, 2);
  const report = JSON.parse(result.stdout);
  assert.match(report.error, /env file \(ENOENT\)/);
  assert.doesNotMatch(result.stdout + result.stderr, /sensitive-path-name/);
});

test('CLI rejects malformed options without echoing argument values', async t => {
  const directory = await fixture(t, '', '');
  for (const args of [['--env'], ['--example', '--json'], ['--env='], ['--weird=secret-value'], ['secret-value'], ['--env', 'x', '--env', 'y']]) {
    const result = run(directory, [...args, '--json']);
    assert.equal(result.status, 2, `Args: ${args.join(' ')}`);
    assert.equal(JSON.parse(result.stdout).ok, false);
    assert.doesNotMatch(result.stdout + result.stderr, /secret-value/);
  }
});

test('CLI help works without environment files', async t => {
  const directory = await fixture(t, null, null);
  const result = run(directory, ['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage: env-audit/);
});
