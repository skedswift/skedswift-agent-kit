import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  CREATOR_TOOL_COUNT,
  DEMO_TOOL_COUNT,
  FIT_UNSUPPORTED_SLUGS,
  OPENAPI_OPERATION_COUNT,
} from '../src/constants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

async function walkFiles(dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

// Construct patterns dynamically so this file never triggers self-matches.
const SECRET_RE = new RegExp(
  [
    '\\b' + 'sk' + '_live_[A-Za-z0-9]*',
    '\\b' + 'sk' + '_test_[A-Za-z0-9]*',
    '\\b' + 'sso' + '_[A-Za-z0-9]{6,}',
    '\\b' + 'ghp' + '_[A-Za-z0-9]{6,}',
    '\\b' + 'gho' + '_[A-Za-z0-9]{6,}',
    '\\b' + 'whsec' + '_[A-Za-z0-9]{6,}',
    '\\b' + 'AKIA' + '[0-9A-Z]{16}\\b',
    'BEGIN' + ' [A-Z ]*PRIVATE KEY',
  ].join('|'),
);

const EMAIL_RE = new RegExp('[A-Za-z0-9._%+-]+' + '@' + '[A-Za-z0-9.-]+\\.[A-Za-z]{2,}');
const LOCAL_PATH_RE = new RegExp('(?:/' + 'Users/|/' + 'home/dace|[A-Za-z]:\\\\' + 'Users\\\\)');
const PRIVATE_REF_RE = new RegExp(
  [
    'billing' + '\\.ts',
    'db' + '\\.ts',
    'worker' + '\\.ts',
    'oauth-provider' + '\\.ts',
    'release-candidates' + '/',
    '\\b' + 'intel' + '/',
  ].join('|'),
);
const RELEASE_ID_RE = new RegExp(
  [
    '20261227-151123-' + 'zsOqFLOb',
    '20261227-102529-' + 'hgEkKGH0',
    '20261228-100649-' + 'bJRh5wKI',
    '20261228-144804-' + 'A5ZH4n8R',
  ].join('|'),
);

describe('Repository hygiene & truthfulness scan', () => {
  it('contains zero secrets, emails, local paths, private server imports, or prod release IDs', async () => {
    const files = await walkFiles(ROOT);
    assert.ok(files.length >= 25, `Expected full kit inventory, found ${files.length} files`);

    for (const file of files) {
      const rel = relative(ROOT, file);
      const text = await readFile(file, 'utf8');
      assert.ok(!SECRET_RE.test(text), `Secret-like token found in ${rel}`);
      assert.ok(!EMAIL_RE.test(text), `Email address found in ${rel}`);
      assert.ok(!LOCAL_PATH_RE.test(text), `Local machine path found in ${rel}`);
      assert.ok(!PRIVATE_REF_RE.test(text), `Private server reference found in ${rel}`);
      assert.ok(!RELEASE_ID_RE.test(text), `Internal release ID found in ${rel}`);
    }
  });

  it('enforces draft private package.json with zero dependencies or install scripts', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.name, 'skedswift-agent-kit');
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
    assert.equal(pkg.optionalDependencies, undefined);
    for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
      assert.equal(pkg.scripts?.[hook], undefined, `Install script "${hook}" is prohibited`);
    }
  });

  it('marks Cursor, Windsurf, and Zed strictly as remote URL recipes pending OAuth verification', async () => {
    const clientSetup = await readFile(join(ROOT, 'docs/CLIENT_SETUP.md'), 'utf8');
    const pendingPhrase = 'remote URL recipe (end-to-end OAuth verification pending)';

    for (const editor of ['Cursor', 'Windsurf', 'Zed']) {
      const matchingLines = clientSetup
        .split(/\r?\n/)
        .filter((line) => line.includes(editor) && line.includes('|'));
      assert.ok(matchingLines.length >= 1, `Missing status table row for ${editor} in docs/CLIENT_SETUP.md`);
      for (const row of matchingLines) {
        assert.ok(row.includes(pendingPhrase), `Expected pending phrase for ${editor} in row: ${row}`);
        assert.ok(!/\bverified end-to-end\b/i.test(row), `Unverified claim for ${editor} in row: ${row}`);
      }
    }

    const files = await walkFiles(ROOT);
    for (const file of files) {
      if (file.endsWith('hygiene.test.mjs')) continue;
      const rel = relative(ROOT, file);
      const text = await readFile(file, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        if (/\b(Cursor|Windsurf|Zed)\b/.test(line) && /\bverified\b/i.test(line)) {
          assert.fail(`Potentially unverified claim for editor in ${rel}: ${line}`);
        }
      }
    }
  });

  it('locks public contract constants (31 tools, 60 OpenAPI ops, 9 demo tools, 10 unsupported slugs including other)', () => {
    assert.equal(CREATOR_TOOL_COUNT, 31);
    assert.equal(OPENAPI_OPERATION_COUNT, 60);
    assert.equal(DEMO_TOOL_COUNT, 9);
    assert.equal(FIT_UNSUPPORTED_SLUGS.length, 10);
    assert.ok(FIT_UNSUPPORTED_SLUGS.includes('other'));
  });
});
