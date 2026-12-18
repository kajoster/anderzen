// Renames photos in the Jottacloud folder and keeps their upload dates, so renaming
// a photo does not move it to the top of the site. Run by .github/workflows/rename.yml.
//
// data/renames.txt, one photo per line (paths as in data/unnamed/list.json):
//
//   R0004465.jpg -> crowd meeting santa.jpg
//   01 Winter/DSC00439.jpg -> forested mountain valley
//
// The new name stays in the photo's folder and keeps its extension if none is given.
// Lines that worked are removed from the file; lines that failed stay, with the reason.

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
  let to = line.slice(sep + 2).trim();
  if (!existing.has(from)) { fail('no such photo in the folder'); continue; }
  if (!to || to.includes('/') || to.includes('\\') || to.startsWith('.') || to.startsWith('_')) {
    fail('the new name must be a plain file name (no folders, not starting with . or _)'); continue;
  }
  if (!path.extname(to) || path.extname(to).length > 5) to += path.extname(from);
  const dir = path.posix.dirname(from);
  to = dir === '.' ? to : `${dir}/${to}`;
  if (to === from) { done.push(`${from} (already named so)`); continue; }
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
  `### Renamed ${done.length} photo(s)`, ...done.map((d) => `- ${d}`),
  ...(failed.length ? ['', `### ${failed.length} failed (kept in ${LIST})`, ...failed.map((f) => `- ${f}`)] : []),
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, report + '\n');
if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `renamed=${done.length}\n`);
if (failed.length) process.exitCode = 1;
