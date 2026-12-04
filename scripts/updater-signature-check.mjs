import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(path.join(tmpdir(), 'notible-updater-check-'));
const validator = fileURLToPath(new URL('./validate-updater-package.mjs', import.meta.url));
const tauri = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
const env = Object.fromEntries(Object.keys(process.env)
  .filter((name) => !name.toUpperCase().startsWith('TAURI_SIGNING_'))
  .map((name) => [name, process.env[name]]));

function run(script, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

function signer(...args) {
  const result = run(tauri, 'signer', ...args);
  assert.equal(result.status, 0, 'Tauri signer failed to create a disposable test fixture');
}

try {
  const version = '1.2.3';
  const exe = `Notible_${version}_x64-setup.exe`;
  const msi = `Notible_${version}_x64_en-US.msi`;
  const output = 'updater';
  const endpoint = 'https://updates.example.test/latest.json';
  const notes = 'Signature check fixture';
  mkdirSync(path.join(root, 'src-tauri'));
  mkdirSync(path.join(root, 'docs'));
  mkdirSync(path.join(root, output));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
  writeFileSync(path.join(root, 'docs/RELEASE_NOTES.md'), `## ${version}\n\n${notes}\n`);

  const goodKey = path.join(root, 'good.key');
  const wrongKey = path.join(root, 'wrong.key');
  const password = 'disposable-fixture';
  for (const key of [goodKey, wrongKey]) {
    signer('generate', '--ci', '--password', password, '--write-keys', key);
  }
  const pubkey = readFileSync(`${goodKey}.pub`, 'utf8').trim();
  writeFileSync(path.join(root, 'src-tauri/tauri.conf.json'), JSON.stringify({
    plugins: { updater: { pubkey, endpoints: [endpoint] } },
  }));
  const files = [exe, msi].map((filename) => path.join(root, output, filename));
  for (const file of files) writeFileSync(file, path.basename(file));
  const sign = (file, key) => {
    signer('sign', '--password', password, '--private-key-path', key, file);
    return readFileSync(`${file}.sig`, 'utf8').trim();
  };
  const [goodExe, goodMsi] = files.map((file) => sign(file, goodKey));
  const wrongExe = sign(files[0], wrongKey);
  const wrongMsi = sign(files[1], wrongKey);

  const writeManifest = (signature) => writeFileSync(path.join(root, output, 'latest.json'), JSON.stringify({
    version, notes,
    platforms: { 'windows-x86_64': { signature, url: new URL(exe, endpoint).href } },
  }));
  const writeSums = () => writeFileSync(path.join(root, output, 'SHA256SUMS'), files.map((file) => (
    `${createHash('sha256').update(readFileSync(file)).digest('hex')}  ${path.basename(file)}\n`
  )).join(''));
  const validate = () => run(validator, '--dir', output);
  const [exeSig, msiSig] = files.map((file) => `${file}.sig`);

  writeManifest(wrongExe);
  writeSums();
  let result = validate();
  assert.equal(result.status, 1, result.stdout);
  for (const label of [`${exe}.sig`, `${msi}.sig`, 'latest.json Windows signature']) {
    assert.ok(result.stderr.includes(`${label}: Signature key ID does not match`), result.stderr);
  }

  writeFileSync(exeSig, goodExe);
  writeFileSync(msiSig, goodMsi);
  result = validate();
  assert.equal(result.status, 1, 'a wrong manifest signature must fail with good sidecars');
  assert.match(result.stderr, /latest\.json Windows signature/);
  writeManifest(goodMsi);
  result = validate();
  assert.equal(result.status, 1, 'a signature from the shipped key must bind the correct installer bytes');
  assert.match(result.stderr, /latest\.json Windows signature: Signature does not verify/);

  writeManifest(goodExe);
  writeFileSync(msiSig, wrongMsi);
  result = validate();
  assert.equal(result.status, 1, 'a wrong MSI signature must fail with good NSIS signatures');
  assert.ok(result.stderr.includes(`${msi}.sig: Signature key ID does not match`), result.stderr);

  writeFileSync(msiSig, goodMsi);
  result = validate();
  assert.equal(result.status, 0, result.stderr);
  console.log('Updater validation passed for disposable Tauri keys and rejected wrong keys and installer bytes.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
