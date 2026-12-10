import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '.git' || name === '.local') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(mjs|js|jsx|json|md|sh)$/.test(name)) out.push(full);
  }
  return out;
}

test('repository contains zero LLM/Vertex SDKs and uses placeholder domains only', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const deps = Object.keys(pkg.dependencies || {});
  assert.equal(deps.some((d) => /genai|vertex|anthropic|openai/i.test(d)), false);

  const files = walk(root);
  const violations = [];
  for (const f of files) {
    if (f.endsWith('hygiene.test.mjs')) continue;
    const txt = readFileSync(f, 'utf8');
    if (/aiplatform\.googleapis\.com|@google\/genai|generateContent/.test(txt)) {
      violations.push(`${f}: contains model/Vertex API reference`);
    }
    for (const m of txt.matchAll(/[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g)) {
      if (!/^(example\.(com|org|net)|your-gcp-project\.iam\.gserviceaccount\.com)$/i.test(m[1])) {
        violations.push(`${f}: non-placeholder email ${m[0]}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});
