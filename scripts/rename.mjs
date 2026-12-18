// Renames photos in the Jottacloud folder and moves them between galleries, keeping
// their upload dates, so neither moves a photo to the top of the site.
// Run by .github/workflows/rename.yml.
//
// data/renames.txt, one photo per line (paths as in data/previews/list.json):
//
//   R0004465.jpg -> crowd-meeting-santa            rename, stays in its folder
//   R0004465.jpg -> Winter/crowd-meeting-santa     rename and move to the Winter gallery
//   R0004465.jpg -> Winter/                        move, keep the name
//   01 Winter/DSC00439.jpg -> /                    move to the top level, keep the name
//   01 Winter/DSC00439.jpg -> /valley              move to the top level and rename
//
// A gallery can be given without its number: "Winter" finds the folder "01 Winter".
// A folder that does not exist yet is created, which makes a new gallery. The extension
// is kept if none is given. Lines that worked are removed from the file; lines that
// failed stay, with the reason.

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SOURCE = process.env.RCLONE_SOURCE;
const LIST = 'data/renames.txt';
const ADDED = 'data/added.json';
if (!SOURCE) throw new Error('RCLONE_SOURCE is not set');

const rclone = (...args) => execFileSync('rclone', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const remote = (rel) => `${SOURCE.replace(/\/+$/, '')}/${rel}`;

const lines = (await fs.readFile(LIST, 'utf8')).split('\n');
const existing = new Set(JSON.parse(rclone('lsjson', '-R', '--files-only', SOURCE)).map((f) => f.Path));
const added = JSON.parse(await fs.readFile(ADDED, 'utf8').catch(() => '{}'));

const displayName = (folder) => folder.replace(/^\d+[\s._-]+/, '').trim() || folder;
const folderNames = () => [...new Set([...existing].filter((p) => p.includes('/')).map((p) => p.split('/')[0]))];

// "Winter" -> the existing "01 Winter"; an unknown name is a new folder.
function resolveFolder(name) {
  const all = folderNames();
  if (all.includes(name)) return name;
  const key = displayName(name).toLowerCase();
  const hits = all.filter((f) => displayName(f).toLowerCase() === key);
  if (hits.length > 1) throw new Error(`"${name}" matches several folders: ${hits.join(', ')}`);
  return hits[0] || name;
}

const kept = [];
const done = [];
const failed = [];

for (const raw of lines) {
  const line = raw.replace(/\s+#\s*failed:.*$/, '').trim();
  if (!line || line.startsWith('#')) { if (raw.trim()) kept.push(raw); continue; }
  const fail = (why) => { failed.push(`${line}: ${why}`); kept.push(`${line}   # failed: ${why}`); };

  const sep = line.indexOf('->');
  if (sep < 0) { fail('use "old name -> new name"'); continue; }
  const from = line.slice(0, sep).trim();
  const target = line.slice(sep + 2).trim();
  if (!existing.has(from)) { fail('no such photo in the folder'); continue; }

  // Split the target into folder and name. No folder: stay put. "/..." = the top level.
  let folder = path.posix.dirname(from) === '.' ? '' : path.posix.dirname(from);
  let name = target;
  if (target.includes('/')) {
    const cut = target.lastIndexOf('/');
    const dir = target.slice(0, cut).replace(/^\/+/, '');
    name = target.slice(cut + 1);
    if (!dir) folder = '';
    else if (dir.includes('/')) { fail('galleries are one folder deep: use "Gallery/name"'); continue; }
    else if (dir.startsWith('.') || dir === '..') { fail('folder names cannot start with "."'); continue; }
    else {
      try { folder = resolveFolder(dir); } catch (err) { fail(err.message); continue; }
    }
  }
  if (!target) { fail('no new name or folder given'); continue; }
  if (!name) name = path.posix.basename(from);
  if (name.includes('\\') || name.startsWith('.') || name.startsWith('_')) {
    fail('the new name cannot start with . or _'); continue;
  }
  if (!path.extname(name) || path.extname(name).length > 5) name += path.extname(from);
  const to = folder ? `${folder}/${name}` : name;
  if (to === from) { done.push(`${from} (already there)`); continue; }
  if (existing.has(to)) { fail(`"${to}" already exists`); continue; }

  try {
    rclone('moveto', remote(from), remote(to));
  } catch (err) {
    fail(String(err.stderr || err.message).trim().split('\n').pop()); continue;
  }
  existing.delete(from);
  existing.add(to);
  if (added[from]) { added[to] = added[from]; delete added[from]; }
  done.push(`${from} -> ${to}`);
}

const sorted = Object.fromEntries(Object.entries(added).sort(([a], [b]) => a.localeCompare(b)));
await fs.writeFile(ADDED, JSON.stringify(sorted, null, 2) + '\n');
if (kept.some((l) => l.trim() && !l.trim().startsWith('#'))) await fs.writeFile(LIST, kept.join('\n') + '\n');
else await fs.rm(LIST);

const report = [
  `### Renamed or moved ${done.length} photo(s)`, ...done.map((d) => `- ${d}`),
  ...(failed.length ? ['', `### ${failed.length} failed (kept in ${LIST})`, ...failed.map((f) => `- ${f}`)] : []),
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, report + '\n');
if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `renamed=${done.length}\n`);
if (failed.length) process.exitCode = 1;
