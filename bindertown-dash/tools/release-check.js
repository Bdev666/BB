// The release gate (.github/workflows/binderdash-release.yml): every check that decides whether a build may become a public release.
// Pure checks, no network; the workflow fetches the GitHub state and passes it in. Each subcommand exits 1 with the reasons when not ok.
//   node tools/release-check.js dist <dir> <version> <win|mac> <sha>   the installer + updater files of one side are all there and agree
//   node tools/release-check.js plan <version> <sha> <tagSha|-> <release.json|->   may this version be released from this commit?
//   node tools/release-check.js assets <version> <sha> <tagSha|-> <release.json> [win|mac|win,mac]   the draft holds every file of the sides
//                                       being released (default both), from this commit
//   node tools/release-check.js sides <win|win,mac>   the build matrix for those sides (JSON), refusing anything else
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SHA_RE = /^[0-9a-f]{40}$/;
// what each side must ship: the installer the player downloads and the file the in-app updater reads (electron-builder 25 names, package.json "build")
const REQUIRED = {
  win: (v) => [`BinderDash-Setup-${v}.exe`, `BinderDash-Setup-${v}.exe.blockmap`, 'latest.yml'],
  mac: (v) => [`BinderDash-${v}-mac.dmg`, `BinderDash-${v}-universal-mac.zip`, 'latest-mac.yml'],
};
const UPDATER = { win: 'latest.yml', mac: 'latest-mac.yml' };

// the bits of latest*.yml the updater uses (no YAML library needed: electron-builder writes a fixed, flat layout)
function readUpdaterYml(text) {
  const out = { version: '', files: [] };
  const v = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text); if (v) out.version = v[1];
  const re = /-\s+url:\s*['"]?([^'"\n]+?)['"]?\s*\n\s+sha512:\s*['"]?([^'"\n]+?)['"]?\s*\n\s+size:\s*(\d+)/g;
  let m; while ((m = re.exec(text))) out.files.push({ url: m[1].trim(), sha512: m[2].trim(), size: Number(m[3]) });
  return out;
}
const sha512 = (file) => crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');

// one side's dist folder (an artifact): required files present, updater file names this version, every file it points at is here
// byte for byte (sha512 + size), and BUILD_SHA says it was built from the commit being released
function checkDist(dir, version, side, sha) {
  const errors = []; const has = (f) => fs.existsSync(path.join(dir, f));
  if (!REQUIRED[side]) return { ok: false, errors: [`unknown side ${side}`], files: [] };
  for (const f of REQUIRED[side](version)) if (!has(f)) errors.push(`${side}: missing ${f}`);
  const built = has('BUILD_SHA') ? fs.readFileSync(path.join(dir, 'BUILD_SHA'), 'utf8').trim() : '';
  if (built !== sha) errors.push(`${side}: built from ${built || '(unknown)'} not ${sha}`);
  if (has(UPDATER[side])) {
    const y = readUpdaterYml(fs.readFileSync(path.join(dir, UPDATER[side]), 'utf8'));
    if (y.version !== version) errors.push(`${side}: ${UPDATER[side]} says ${y.version || '(none)'} not ${version}`);
    if (!y.files.length) errors.push(`${side}: ${UPDATER[side]} lists no files`);
    for (const f of y.files) {
      if (!has(f.url)) { errors.push(`${side}: ${UPDATER[side]} points at ${f.url}, which is missing`); continue; }
      const p = path.join(dir, f.url);
      if (fs.statSync(p).size !== f.size) errors.push(`${side}: ${f.url} size differs from ${UPDATER[side]}`);
      else if (sha512(p) !== f.sha512) errors.push(`${side}: ${f.url} sha512 differs from ${UPDATER[side]}`);
    }
  }
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f !== 'BUILD_SHA' && (/\.(exe|dmg|zip|blockmap)$/.test(f) || f === UPDATER[side])) : [];
  return { ok: !errors.length, errors, files };
}

// may version v be released from commit sha? Never over a published release, never by moving a tag, and a left-over draft only
// when it was made for this same commit
function releasePlan({ version, sha, tagSha, release }) {
  const errors = [];
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) errors.push(`bad version "${version}"`);
  if (!SHA_RE.test(sha || '')) errors.push(`bad commit "${sha}" (a full 40-character SHA is required)`);
  if (tagSha && tagSha !== sha) errors.push(`tag v${version} already points at ${tagSha}, not ${sha}: tags are never moved`);
  if (release && !release.draft) errors.push(`v${version} is already published: a published release is never overwritten`);
  if (release && release.draft && release.target_commitish !== sha) errors.push(`a draft v${version} exists for ${release.target_commitish}: delete that draft first`);
  return { ok: !errors.length, errors, reuseDraft: !!(release && release.draft && !errors.length) };
}

// which sides a release ships: Windows alone, or Windows + macOS (a Mac-only release is not offered)
const SIDE_SETS = { win: ['win'], 'win,mac': ['win', 'mac'] };
const MATRIX = { win: { os: 'windows-latest', side: 'win', args: '--win nsis --x64' }, mac: { os: 'macos-latest', side: 'mac', args: '--mac --universal' } };
function parseSides(x) { const k = String(x || '').replace(/\s|\+/g, ',').replace(/,+/g, ','); return SIDE_SETS[k] || null; }

// the draft right before it is opened to players: every file of the sides being released on it, from this commit.
// A side that is not released must have no files on the draft (no half-uploaded Mac files on a Windows-only release).
function checkAssets({ version, sha, tagSha, release, sides = ['win', 'mac'] }) {
  const errors = [];
  if (!sides || !sides.length || sides.some((x) => !REQUIRED[x])) return { ok: false, errors: [`bad sides ${JSON.stringify(sides)}`] };
  if (!release) return { ok: false, errors: ['no draft release'] };
  if (!release.draft) errors.push('the release is not a draft any more');
  if (release.target_commitish !== sha) errors.push(`the draft targets ${release.target_commitish}, not ${sha}`);
  if (tagSha && tagSha !== sha) errors.push(`tag v${version} points at ${tagSha}, not ${sha}`);
  const names = new Set((release.assets || []).filter((a) => a.state === undefined || a.state === 'uploaded').map((a) => a.name));
  for (const side of sides) for (const f of REQUIRED[side](version)) if (!names.has(f)) errors.push(`the draft lacks ${f}`);
  for (const side of Object.keys(REQUIRED).filter((x) => !sides.includes(x))) for (const f of REQUIRED[side](version)) if (names.has(f)) errors.push(`the draft has ${f}, but ${side} is not in this release`);
  return { ok: !errors.length, errors };
}

module.exports = { checkDist, releasePlan, checkAssets, readUpdaterYml, parseSides, REQUIRED, MATRIX };

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  const json = (p) => (!p || p === '-' ? null : JSON.parse(fs.readFileSync(p, 'utf8') || 'null'));
  const tag = (x) => (!x || x === '-' ? '' : x);
  let r;
  if (cmd === 'dist') r = checkDist(a[0], a[1], a[2], a[3]);
  else if (cmd === 'plan') r = releasePlan({ version: a[0], sha: a[1], tagSha: tag(a[2]), release: json(a[3]) });
  else if (cmd === 'assets') { const sides = a[4] ? parseSides(a[4]) : ['win', 'mac']; r = sides ? checkAssets({ version: a[0], sha: a[1], tagSha: tag(a[2]), release: json(a[3]), sides }) : { ok: false, errors: [`bad sides "${a[4]}" (win or win,mac)`] }; }
  else if (cmd === 'sides') { const sides = parseSides(a[0]); r = sides ? { ok: true, out: JSON.stringify({ include: sides.map((x) => MATRIX[x]) }) } : { ok: false, errors: [`bad sides "${a[0]}" (win or win,mac)`] }; }
  else { console.error('usage: release-check.js dist|plan|assets ...'); process.exit(2); }
  if (!r.ok) { console.error(`✖ release check (${cmd}) failed:\n  ${r.errors.join('\n  ')}`); process.exit(1); }
  if (r.out) console.log(r.out); else if (r.files) console.log(r.files.join('\n')); else console.log(`✔ release check (${cmd}) ok${r.reuseDraft ? ' (re-using the draft for this commit)' : ''}`);
}
