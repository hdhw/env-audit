const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Parse a single-line dotenv file. Issues never contain source lines or values. */
export function parseEnv(text) {
  const entries = new Map();
  const issues = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    const lineNumber = index + 1;
    if (!line || line.startsWith('#')) continue;

    const declaration = line.replace(/^export\s+/, '');
    const equals = declaration.indexOf('=');
    const key = equals < 0 ? '' : declaration.slice(0, equals).trim();
    if (!KEY.test(key)) {
      issues.push({ type: 'invalid-syntax', line: lineNumber });
      continue;
    }

    const raw = declaration.slice(equals + 1).trim();
    let value;
    if (raw.startsWith('"') || raw.startsWith("'")) {
      const quote = raw[0];
      let closing = -1;
      for (let cursor = 1; cursor < raw.length; cursor += 1) {
        if (quote === '"' && raw[cursor] === '\\') {
          cursor += 1;
          continue;
        }
        if (raw[cursor] === quote) {
          closing = cursor;
          break;
        }
      }
      if (closing < 0) {
        issues.push({ type: 'invalid-syntax', line: lineNumber });
        // A later KEY=value line may be part of this malformed multiline secret.
        // Do not reinterpret any remaining content as reportable key names.
        break;
      }
      if (!/^(?:\s*#.*)?$/.test(raw.slice(closing + 1))) {
        issues.push({ type: 'invalid-syntax', line: lineNumber });
        continue;
      }
      value = raw.slice(1, closing);
      if (quote === '"') {
        value = value.replace(/\\([nrt"\\])/g, (_, escape) => ({
          n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\',
        })[escape]);
      }
    } else {
      value = raw.split('#', 1)[0].trim();
    }

    if (entries.has(key)) {
      issues.push({ type: 'duplicate-key', key, line: lineNumber });
    }
    entries.set(key, { value, line: lineNumber });
  }
  return { entries, issues };
}

/** Every key declared in the example is required and must have a nonblank value. */
export function auditEnv(exampleText, envText, { allowExtra = false } = {}) {
  const example = parseEnv(exampleText);
  const env = parseEnv(envText);
  const issues = [
    ...example.issues.map(issue => ({ source: 'example', ...issue })),
    ...env.issues.map(issue => ({ source: 'env', ...issue })),
  ];

  for (const key of example.entries.keys()) {
    const entry = env.entries.get(key);
    if (!entry) issues.push({ source: 'env', type: 'missing-key', key });
    else if (!entry.value.trim()) {
      issues.push({ source: 'env', type: 'empty-value', key, line: entry.line });
    }
  }
  if (!allowExtra) {
    for (const [key, entry] of env.entries) {
      if (!example.entries.has(key)) {
        issues.push({ source: 'env', type: 'extra-key', key, line: entry.line });
      }
    }
  }

  return {
    ok: issues.length === 0,
    expectedKeys: example.entries.size,
    actualKeys: env.entries.size,
    issues,
  };
}
