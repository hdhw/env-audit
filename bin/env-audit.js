#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { auditEnv } from '../src/audit.js';

const HELP = `env-audit — check .env files without printing values

Usage: env-audit [options]

  --example <path>   Required key definitions (default: .env.example)
  --env <path>       Environment file to check (default: .env)
  --allow-extra      Permit keys absent from the example
  --json            Print a machine-readable report
  -h, --help        Show this help

Every example key is required and must have a nonblank value.
Exit codes: 0 clean, 1 findings, 2 usage or file error.
`;

function parseArgs(args) {
  const options = { example: '.env.example', env: '.env', allowExtra: false, json: false };
  const seen = new Set();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '-h' || argument === '--help') { options.help = true; continue; }
    if (argument === '--json') { options.json = true; continue; }
    if (argument === '--allow-extra') { options.allowExtra = true; continue; }
    const match = /^(--example|--env)(?:=(.*))?$/.exec(argument);
    if (!match) throw new Error('Unknown option or unexpected positional argument. Use --help.');
    const key = match[1].slice(2);
    if (seen.has(key)) throw new Error('A file option was supplied more than once. Use --help.');
    seen.add(key);
    const path = match[2] ?? args[++index];
    if (!path || (match[2] === undefined && path.startsWith('-'))) {
      throw new Error('A file option is missing its path. Use --help.');
    }
    options[key] = path;
  }
  return options;
}

function reportError(message, json) {
  if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  else console.error(`env-audit: ${message}`);
  process.exitCode = 2;
}

async function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); }
  catch (error) { reportError(error.message, process.argv.includes('--json')); return; }
  if (options.help) { console.log(HELP); return; }

  const contents = {};
  for (const source of ['example', 'env']) {
    try { contents[source] = await readFile(options[source], 'utf8'); }
    catch (error) {
      // File-system errors may contain paths. Report only a source label and error code.
      const code = /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'READ_ERROR';
      reportError(`Unable to read ${source} file (${code}).`, options.json);
      return;
    }
  }
  const report = auditEnv(contents.example, contents.env, options);
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else if (report.ok) console.log(`Clean: ${report.expectedKeys} required keys checked.`);
  else {
    console.log(`${report.issues.length} issue(s) found:`);
    for (const issue of report.issues) {
      const location = `${issue.source}${issue.line ? `:${issue.line}` : ''}`;
      console.log(`  ${location}  ${issue.type}${issue.key ? `  ${issue.key}` : ''}`);
    }
  }
  process.exitCode = report.ok ? 0 : 1;
}

main().catch(() => reportError('Unexpected error while checking environment files.', process.argv.includes('--json')));
