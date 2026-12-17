// The release gate without releasing anything: tools/release-check.js on fake build folders and fake GitHub states, and the two
// workflows read as data (what triggers them, what they may write, which job waits for which).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const yaml = require('js-yaml');
const { checkDist, releasePlan, checkAssets, parseSides } = require('./release-check');
const { execFileSync } = require('child_process');

const V = '2.0.9'; const SHA = 'a'.repeat(40); const OTHER = 'b'.repeat(40);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-release-'));
const b64 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');
// a build folder like electron-builder leaves it (the bytes are fake, the layout and the updater file are real)
function dist(side, { version = V, sha = SHA, drop = [], badHash = false, ymlVersion = version } = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, `${side}-`));
  const main = side === 'win' ? `BinderDash-Setup-${version}.exe` : `BinderDash-${version}-universal-mac.zip`;
  const files = side === 'win' ? [main, `${main}.blockmap`] : [main, `BinderDash-${version}-mac.dmg`, `${main}.blockmap`];
  const bytes = {}; for (const f of files) { bytes[f] = Buffer.from(`${f}-${Math.random()}`); fs.writeFileSync(path.join(dir, f), bytes[f]); }
  const yml = side === 'win' ? 'latest.yml' : 'latest-mac.yml';
  const listed = side === 'win' ? [main] : [main, `BinderDash-${version}-mac.dmg`];
  fs.writeFileSync(path.join(dir, yml), `version: ${ymlVersion}\nfiles:\n${listed.map((f) => `  - url: ${f}\n    sha512: ${badHash ? 'x' + b64(bytes[f]).slice(1) : b64(bytes[f])}\n    size: ${bytes[f].length}\n`).join('')}path: ${main}\nsha512: ${b64(bytes[main])}\nreleaseDate: '2026-12-17T00:00:00.000Z'\n`);
  fs.writeFileSync(path.join(dir, 'BUILD_SHA'), `${sha}\n`);
  for (const f of drop) fs.rmSync(path.join(dir, f));
  return dir;
}
const assetsOf = (names) => names.map((name) => ({ name, state: 'uploaded' }));
const ALL = [`BinderDash-Setup-${V}.exe`, `BinderDash-Setup-${V}.exe.blockmap`, 'latest.yml', `BinderDash-${V}-mac.dmg`, `BinderDash-${V}-universal-mac.zip`, 'latest-mac.yml'];

let n = 0; const t = (name, fn) => { n++; try { fn(); } catch (e) { console.error(`✖ ${name}`); throw e; } };

t('a complete build of each side passes and lists the files to upload', () => {
  const w = checkDist(dist('win'), V, 'win', SHA); assert.ok(w.ok, w.errors.join()); assert.ok(w.files.includes('latest.yml') && w.files.some((f) => f.endsWith('.exe')));
  const m = checkDist(dist('mac'), V, 'mac', SHA); assert.ok(m.ok, m.errors.join()); assert.ok(m.files.includes('latest-mac.yml') && m.files.some((f) => f.endsWith('.dmg')));
});
t('a missing installer or updater file stops it', () => {
  for (const f of [`BinderDash-${V}-mac.dmg`, 'latest-mac.yml', `BinderDash-${V}-universal-mac.zip`]) assert.ok(!checkDist(dist('mac', { drop: [f] }), V, 'mac', SHA).ok, f);
  for (const f of [`BinderDash-Setup-${V}.exe`, 'latest.yml', `BinderDash-Setup-${V}.exe.blockmap`]) assert.ok(!checkDist(dist('win', { drop: [f] }), V, 'win', SHA).ok, f);
  assert.ok(!checkDist(path.join(tmp, 'nothing-here'), V, 'win', SHA).ok, 'an empty / missing artifact');
});
t('an updater file for another version, or bytes that do not match it, stop it', () => {
  assert.ok(!checkDist(dist('win', { ymlVersion: '2.0.8' }), V, 'win', SHA).ok);
  assert.ok(!checkDist(dist('mac', { badHash: true }), V, 'mac', SHA).ok);
  assert.ok(!checkDist(dist('win', { version: '2.0.8' }), V, 'win', SHA).ok, 'files of another version');
});
t('a side built from another commit stops it (SHA does not match)', () => {
  const r = checkDist(dist('mac', { sha: OTHER }), V, 'mac', SHA); assert.ok(!r.ok && /built from/.test(r.errors.join()));
  assert.ok(!checkDist(dist('win', { drop: ['BUILD_SHA'] }), V, 'win', SHA).ok, 'no BUILD_SHA = unknown commit');
});
t('the plan: a new version from a full SHA is fine; a short SHA or bad version is not', () => {
  assert.ok(releasePlan({ version: V, sha: SHA, tagSha: '', release: null }).ok);
  assert.ok(!releasePlan({ version: V, sha: 'abc1234', tagSha: '', release: null }).ok);
  assert.ok(!releasePlan({ version: 'v2.0.9', sha: SHA, tagSha: '', release: null }).ok);
});
t('the plan: a published release is never overwritten', () => {
  const r = releasePlan({ version: V, sha: SHA, tagSha: SHA, release: { draft: false, target_commitish: SHA } });
  assert.ok(!r.ok && /never overwritten/.test(r.errors.join()));
});
t('the plan: a tag that points elsewhere is never moved', () => {
  const r = releasePlan({ version: V, sha: SHA, tagSha: OTHER, release: null });
  assert.ok(!r.ok && /never moved/.test(r.errors.join()));
});
t('the plan: a left-over draft is reused only for the same commit', () => {
  assert.ok(releasePlan({ version: V, sha: SHA, tagSha: '', release: { draft: true, target_commitish: SHA } }).reuseDraft);
  assert.ok(!releasePlan({ version: V, sha: SHA, tagSha: '', release: { draft: true, target_commitish: 'main' } }).ok, 'the v2.0.8 problem: target "main"');
});
t('the draft is opened only with every file of both sides, on this commit', () => {
  const ok = { draft: true, target_commitish: SHA, assets: assetsOf(ALL) };
  assert.ok(checkAssets({ version: V, sha: SHA, tagSha: '', release: ok }).ok);
  for (const f of ALL) assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: { ...ok, assets: assetsOf(ALL.filter((x) => x !== f)) } }).ok, `without ${f}`);
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: { ...ok, assets: [...assetsOf(ALL.slice(1)), { name: ALL[0], state: 'starter' }] } }).ok, 'an upload that did not finish');
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: { ...ok, target_commitish: 'main' } }).ok);
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: { ...ok, draft: false } }).ok);
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: null }).ok);
});

// ---- the workflows as data ----
const wf = (f) => yaml.load(fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', f), 'utf8'));
const runs = (job) => (job.steps || []).map((s) => s.run || '').join('\n');
t('CI: push + pull request, read-only, builds with --publish never, no release / tag commands', () => {
  const ci = wf('binderdash-ci.yml');
  assert.ok(ci.on.push && ci.on.pull_request && !ci.on.workflow_dispatch);
  assert.deepStrictEqual(ci.permissions, { contents: 'read' });
  for (const [name, job] of Object.entries(ci.jobs)) {
    assert.ok(!job.permissions, `${name} asks for more permissions`);
    const r = runs(job);
    assert.ok(!/gh release|git tag|git push|--publish (always|onTag)/.test(r), `${name} could publish`);
    if (/electron-builder/.test(r)) assert.ok(/--publish never/.test(r), `${name}: electron-builder without --publish never`);
  }
  assert.strictEqual(fs.existsSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'binderdash-windows.yml')), false, 'the old auto-release workflow is gone');
});
t('release: by hand only, one SHA, publish waits for prepare + both builds, opens only in publish mode', () => {
  const rel = wf('binderdash-release.yml');
  assert.deepStrictEqual(Object.keys(rel.on), ['workflow_dispatch']);
  assert.ok(rel.on.workflow_dispatch.inputs.sha.required); assert.strictEqual(rel.on.workflow_dispatch.inputs.mode.default, 'verify');
  assert.deepStrictEqual(rel.permissions, { contents: 'read' });
  const { prepare, build, publish } = rel.jobs;
  assert.strictEqual(rel.on.workflow_dispatch.inputs.platforms.default, 'win');
  assert.deepStrictEqual(rel.on.workflow_dispatch.inputs.platforms.options, ['win', 'win,mac']);
  assert.strictEqual(build.strategy.matrix, '${{ fromJSON(needs.prepare.outputs.matrix) }}', 'the build matrix comes from the chosen platforms');
  assert.strictEqual(build.needs, 'prepare'); assert.strictEqual(build.steps[0].with.ref, '${{ needs.prepare.outputs.sha }}');
  assert.ok(/rev-parse HEAD/.test(runs(build)) && /npm run check/.test(runs(build)) && /--publish never/.test(runs(build)));
  assert.deepStrictEqual(publish.needs, ['prepare', 'build']);
  assert.ok(/success\(\)/.test(publish.if) && !/always\(\)|failure\(\)|cancelled\(\)/.test(publish.if), 'a failed / cancelled build must stop it');
  assert.deepStrictEqual(publish.permissions, { contents: 'write' }); assert.ok(!prepare.permissions && !build.permissions, 'only publish may write');
  const order = publish.steps.map((s) => s.name || s.uses);
  const at = (re) => order.findIndex((x) => re.test(x));
  assert.ok(at(/Every chosen side complete/) < at(/Still allowed/) && at(/Still allowed/) < at(/Draft release/) && at(/Draft release/) < at(/holds every file/) && at(/holds every file/) < at(/Open the release/));
  const open = publish.steps.find((s) => /Open the release/.test(s.name || ''));
  assert.strictEqual(open.if, "${{ inputs.mode == 'publish' }}");
  assert.ok(/--draft --target "\$SHA"/.test(runs(publish)), 'the draft is made on the built commit');
  const mac = publish.steps.find((x) => x.with && x.with.name === 'release-mac');
  assert.strictEqual(mac.if, "${{ needs.prepare.outputs.sides == 'win,mac' }}", 'a Windows-only release never waits for a Mac artifact');
  assert.ok(/release\.json "\$SIDES"/.test(runs(publish)), 'the draft check knows which sides are released');
  for (const j of [prepare, publish]) assert.ok(j.steps.some((x) => x.with && x.with.path === 'gate' && x.with.ref === '${{ github.sha }}'), 'the gate comes from the workflow commit');
  for (const [name, job] of Object.entries(rel.jobs)) assert.ok(!/git tag|git push|gh release delete|--force/.test(runs(job)), `${name} moves tags or deletes releases`);
});

t('Windows-only: the draft needs the 3 Windows files and no Mac file; both: all 6', () => {
  const WIN = ALL.slice(0, 3); const ok = { draft: true, target_commitish: SHA, assets: assetsOf(WIN) };
  assert.ok(checkAssets({ version: V, sha: SHA, tagSha: '', release: ok, sides: ['win'] }).ok);
  for (const f of WIN) assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: { ...ok, assets: assetsOf(WIN.filter((x) => x !== f)) }, sides: ['win'] }).ok, `without ${f}`);
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: { ...ok, assets: assetsOf([...WIN, ALL[5]]) }, sides: ['win'] }).ok, 'a stray Mac file');
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: ok }).ok, 'default is still both sides');
  assert.ok(!checkAssets({ version: V, sha: SHA, tagSha: '', release: ok, sides: ['linux'] }).ok);
});
t('platforms: only win or win,mac; the CLI gives the build matrix', () => {
  assert.deepStrictEqual(parseSides('win'), ['win']); assert.deepStrictEqual(parseSides('win,mac'), ['win', 'mac']); assert.deepStrictEqual(parseSides('win+mac'), ['win', 'mac']);
  for (const x of ['', 'mac', 'linux', 'win,linux']) assert.strictEqual(parseSides(x), null, x);
  const m = JSON.parse(execFileSync('node', [path.join(__dirname, 'release-check.js'), 'sides', 'win']).toString());
  assert.deepStrictEqual(m.include.map((x) => [x.side, x.os, x.args]), [['win', 'windows-latest', '--win nsis --x64']]);
  assert.strictEqual(JSON.parse(execFileSync('node', [path.join(__dirname, 'release-check.js'), 'sides', 'win,mac']).toString()).include.length, 2);
  assert.throws(() => execFileSync('node', [path.join(__dirname, 'release-check.js'), 'sides', 'mac'], { stdio: 'pipe' }));
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`release gate tests passed (${n})`);
