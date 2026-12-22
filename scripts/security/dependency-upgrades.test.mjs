import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const webRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const eslintRequire = createRequire(webRequire.resolve('eslint/package.json'));
const minimatchRequire = createRequire(eslintRequire.resolve('minimatch/package.json'));
const expand = minimatchRequire('brace-expansion');
const parseAddresses = webRequire('nodemailer/lib/addressparser');
const nodemailer = webRequire('nodemailer');

test('checks all locked copies of Vite, Better Auth, semver and parse5 against the reviewed versions', () => {
  const lock = readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const packages = lock.split('\npackages:\n')[1].split('\nsnapshots:')[0];
  const versions = (name) => [...packages.matchAll(/^  '?([^'\n]+)@([^@':\n]+)'?:$/gm)]
    .filter(([, pkg]) => pkg === name).map(([, , version]) => version).sort();
  const root = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const web = JSON.parse(readFileSync(new URL('../../apps/web/package.json', import.meta.url), 'utf8'));

  // CVE-2026-140097 and CVE-2026-141323. Keep the adapters aligned with Better Auth.
  assert.deepEqual(versions('vite'), ['7.3.8']);
  assert.equal(root.devDependencies.vite, versions('vite')[0]);
  assert.deepEqual(versions('better-auth'), ['1.7.31']);
  for (const name of ['better-auth', '@better-auth/drizzle-adapter', '@better-auth/passkey']) {
    assert.equal(web.dependencies[name], versions('better-auth')[0]);
    assert.deepEqual(versions(name), versions('better-auth'), name);
  }
  // CVE-2026-137201 affects both transitive branches.
  assert.deepEqual(versions('semver'), ['6.3.2', '7.8.6']);
  // CVE-2026-133245. jsdom brings in parse5 for DOM tests.
  assert.deepEqual(versions('parse5'), ['8.1.1']);
});

test('pins patched Nodemailer and the compatible legacy brace-expansion API', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../apps/web/package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.dependencies.nodemailer, '10.1.4');
  assert.equal(webRequire('nodemailer/package.json').version, manifest.dependencies.nodemailer);
  assert.equal(minimatchRequire('brace-expansion/package.json').version, '1.1.21');
  assert.deepEqual(expand('file-{a,b}-{1..2}'), ['file-a-1', 'file-a-2', 'file-b-1', 'file-b-2']);
});

test('legacy expansion bounds deep nesting, chained groups and repeated rewrites', () => {
  const patterns = ['{'.repeat(4000) + 'a,b' + '}'.repeat(4000), '{a}'.repeat(4000), '{a}' + '}'.repeat(4000) + ',z}'];
  for (const pattern of patterns) {
    const result = expand(pattern, { max: 10, maxLength: 1000, maxDepth: 16, maxRewrites: 8 });
    assert.ok(result.length <= 10);
    assert.ok(result.reduce((sum, item) => sum + item.length, 0) <= 1000);
  }
});

test('quoted local-part comments do not append a second domain to envelope addresses', () => {
  const parsed = parseAddresses('"user"@example.invalid(x)evil.invalid');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].address, 'user@example.invalid');
});

test('notification message generation remains compatible without SMTP or network access', async () => {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  const info = await transport.sendMail({
    from: 'sender@example.invalid', to: 'recipient@example.invalid',
    subject: 'Synthetic security regression', text: 'Synthetic notification only.',
  });
  assert.deepEqual(info.envelope.to, ['recipient@example.invalid']);
  assert.match(info.message.toString(), /Synthetic security regression/);
});
