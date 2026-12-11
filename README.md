# env-audit

Catch missing configuration before starting an app. Compare a `.env` file with
`.env.example` and get a short report of missing keys, blank values, duplicate
declarations, unexpected keys, and malformed lines.

**The CLI never prints environment values.** Reports contain key names, source
labels, line numbers, and issue types. It only reads the two files you select;
it does not load them into your shell or change them.

## Install

Requires **Node.js 22 or newer**. There are no third-party dependencies.

```sh
git clone https://github.com/hdhw/env-audit.git
cd env-audit
npm link
env-audit --help
```

You can also run `node bin/env-audit.js` directly without installing anything.

## Use

From the directory containing your app's `.env` and `.env.example`:

```sh
env-audit
```

For example, given this `.env.example`:

```dotenv
APP_NAME=
PORT=3000
API_TOKEN=
```

And a `.env` with `APP_NAME` and `PORT` filled in, plus a stale `OLD_OPTION`:

```text
2 issue(s) found:
  env  missing-key  API_TOKEN
  env:3  extra-key  OLD_OPTION
```

Every key in the example is required and must have a nonblank value in the actual
file. Example values are documentation, not defaults or values to compare against.
Whitespace-only quoted values also count as blank. Duplicate declarations are
always reported, even if their values match; the last valid declaration is used
for the remaining checks.

```sh
# Check a different pair of files.
env-audit --example config/.env.example --env config/.env.production

# Keep app-specific extras but still check every required key.
env-audit --allow-extra

# Machine-readable report for a script or CI job.
env-audit --json

# Try the included sample. It has no credentials.
node bin/env-audit.js --example examples/.env.example --env examples/demo.env
```

| Option | Meaning |
| --- | --- |
| `--example <path>` | Required-key file; defaults to `.env.example` |
| `--env <path>` | Actual configuration file; defaults to `.env` |
| `--allow-extra` | Permit keys that are absent from the example |
| `--json` | Print a JSON report, including usage/file errors |
| `-h`, `--help` | Show help |

File options also accept `--env=path` and `--example=path`. Relative paths resolve
from your current working directory.

## Exit codes and JSON

| Code | Meaning |
| --- | --- |
| `0` | Both files parsed and all checks passed |
| `1` | One or more configuration or syntax issues |
| `2` | Invalid command arguments, unreadable file, or runtime error |

Example JSON report:

```json
{
  "ok": false,
  "expectedKeys": 2,
  "actualKeys": 1,
  "issues": [
    { "source": "env", "type": "missing-key", "key": "API_TOKEN" }
  ]
}
```

Issue types are `missing-key`, `empty-value`, `extra-key`, `duplicate-key`, and
`invalid-syntax`. Syntax issues include only a line number because the source line
may contain a secret. Read errors identify `example` or `env` and the error code,
without printing the selected file path. Key names are included in reports, so
treat logs appropriately if your configuration names themselves are sensitive.

## Supported dotenv syntax

- One `KEY=value` declaration per line, with optional leading `export`.
- Keys use letters, digits, and underscores, and cannot begin with a digit.
- Blank lines, `#` comment lines, UTF-8 BOM, and CRLF are supported.
- Unquoted values are trimmed; the first `#` starts a comment.
- Single or double quotes preserve spaces and `#` characters. A closing quote
  may be followed only by whitespace and/or a comment.
- Double quotes decode `\n`, `\r`, `\t`, `\"`, and `\\`. Other escapes remain
  literal. Single-quoted values remain literal.

Multiline values, backtick quoting, interpolation (`${NAME}`), shell commands,
type checking, network validation, and reading the process environment are outside
the scope of this tool. An interpolation string is considered a nonempty literal;
env-audit does not verify that its referenced variable exists. Keep these rules in
mind if your application uses a dotenv parser with different syntax.

An unterminated single or double quote reports a syntax issue and stops parsing
that file. Remaining lines may be secret value content, so they are not treated
as new key declarations. Fix the quoted value and rerun to check later keys.

The repository ignores `.env`, `.env.*`, and `*.env`; `.env.example` and the safe
`examples/demo.env` sample are allowed. Review any example file before committing
it, as Git ignore rules cannot determine whether a value is a real credential.

## Library

```js
import { auditEnv } from './src/audit.js';

const report = auditEnv('PORT=\n', 'PORT=3000\n', { allowExtra: false });
console.log(report.ok); // true
```

`auditEnv(exampleText, envText, options)` returns the same value-free report as
the CLI. `parseEnv(text)` is also exported for custom integrations; its `entries`
map contains parsed values in memory, so do not log that map.

## Development

```sh
npm test
```

Tests use Node's built-in test runner and temporary files, including CLI checks
for exit codes and value leakage. GitHub Actions runs them on Linux and Windows
with Node 22 and 24.

MIT licensed.
