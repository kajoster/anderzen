// Builds the static site from a folder of photos.
//
//   <folder>/
//     *.jpg                 <- photos in the root = the main gallery
//     01 Landscapes/*.jpg   <- each subfolder = one gallery (the number prefix only sets the order)
//     info.md, contact.md   <- optional: override the text in content/
//
// The folder is either local (PHOTOS_DIR, default ./photos) or an rclone remote
// (RCLONE_SOURCE, e.g. "jotta:Portfolio"). With a remote, only photos that have not
// been processed before are downloaded; the resized images are kept in .cache/.
//
// Photos are sorted newest first by the date they first appeared in the folder
// ("upload date"), which is remembered in data/added.json.

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { marked } from 'marked';

const ROOT = process.cwd();
const RCLONE_SOURCE = process.env.RCLONE_SOURCE || '';
const PHOTOS = path.resolve(ROOT, process.env.PHOTOS_DIR || 'photos');
const OUT = path.resolve(ROOT, 'dist');
const CACHE = path.resolve(ROOT, '.cache');
const CACHE_IMG = path.join(CACHE, 'img');
const DOWNLOADS = path.join(CACHE, 'download');
const ADDED_FILE = path.resolve(ROOT, 'data/added.json');
// Only CI records new upload dates, so local previews never touch data/added.json.
const RECORD_DATES = !!process.env.CI || process.env.RECORD_DATES === '1';
const BASE = ('/' + (process.env.BASE_PATH || '').replace(/^\/+|\/+$/g, '') + '/').replace('//', '/');
// The site's full address, e.g. https://anderzen.fi (set by CI); needed for link previews.
const ORIGIN = (process.env.SITE_URL || '').replace(/^(https?:\/\/[^/]+).*$/, '$1');

const WIDTHS = [480, 960, 1600, 2560];
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.avif']);
const TEXT_FILES = new Set(['info.md', 'contact.md']);

const config = JSON.parse(await fs.readFile(path.join(ROOT, 'site.config.json'), 'utf8'));

// ---------- helpers ----------
const esc = (s = '') =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const slugify = (s) =>
  s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gallery';
const displayName = (folder) => folder.replace(/^\d+[\s._-]+/, '').trim() || folder;
const hidden = (rel) => rel.split('/').some((part) => part.startsWith('.') || part.startsWith('_'));
const isImage = (rel) => IMAGE_EXT.has(path.extname(rel).toLowerCase());

function altFromFilename(file, fallback) {
  // Camera-style names (IMG_1234, DSC01234, R0013464, PXL_20241015_190614523.NIGHT,
  // 1772207331000_R0013464, 20240101_123456) say nothing useful: drop every part that
  // is a number, a camera code or a phone-camera tag, and fall back if nothing is left.
  const words = path.parse(file).name.split(/[-_.\s]+/).filter((part) => part &&
    !/^\d+$/.test(part) &&
    !/^(img|dsc|dscf|dscn|mg|pxl|mvimg|p|r|l)\d*$/i.test(part) &&
    !/^[a-z]{0,4}\d{3,}[a-z]?$/i.test(part) &&
    // Phone tags are upper case (PXL_..._NIGHT); a lower-case "night" is a real word.
    !/^(NIGHT|PORTRAIT|PANO|HDR|MP|RAW)$/.test(part));
  return words.length ? words.join(' ') : fallback;
}

async function readJSON(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}

async function pool(items, size, fn) {
  const results = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) { const n = i++; results[n] = await fn(items[n], n); }
  }));
  return results;
}

const rclone = (...args) => execFileSync('rclone', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });

// ---------- source: list every file as { rel, size, mtimeMs } ----------
async function walk(dir, rel = '') {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walk(path.join(dir, entry.name), r)));
    else if (entry.isFile()) {
      const st = await fs.stat(path.join(dir, entry.name));
      out.push({ rel: r, size: st.size, mtimeMs: Math.round(st.mtimeMs) });
    }
  }
  return out;
}

let listing;
if (RCLONE_SOURCE) {
  console.log(`Listing ${RCLONE_SOURCE}`);
  listing = JSON.parse(rclone('lsjson', '-R', '--files-only', RCLONE_SOURCE))
    .map((f) => ({ rel: f.Path, size: f.Size, mtimeMs: Date.parse(f.ModTime) }));
} else {
  listing = existsSync(PHOTOS) ? await walk(PHOTOS) : [];
}
listing = listing.filter((f) => !hidden(f.rel));
const fileInfo = new Map(listing.map((f) => [f.rel, f]));

// Local path of a file in the source; with rclone it must have been fetched first.
const localPath = (rel) => path.join(RCLONE_SOURCE ? DOWNLOADS : PHOTOS, rel);

async function fetchFiles(rels) {
  if (!RCLONE_SOURCE || !rels.length) return;
  const list = path.join(CACHE, 'files-from.txt');
  await fs.writeFile(list, rels.join('\n') + '\n');
  console.log(`Downloading ${rels.length} file(s) from ${RCLONE_SOURCE}`);
  rclone('copy', RCLONE_SOURCE, DOWNLOADS, '--files-from-raw', list, '--transfers', '4');
}

// ---------- collect galleries ----------
const images = listing.filter((f) => isImage(f.rel));
const folders = [...new Set(images.filter((f) => f.rel.includes('/')).map((f) => f.rel.split('/')[0]))]
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const galleries = [];
const usedSlugs = new Set(['info', 'contact', 'img', 'assets']);
for (const folder of folders) {
  // Photos in sub-subfolders belong to the top-level gallery too.
  const files = images.filter((f) => f.rel.startsWith(folder + '/')).map((f) => f.rel);
  let slug = slugify(displayName(folder));
  while (usedSlugs.has(slug)) slug += '-2';
  usedSlugs.add(slug);
  galleries.push({ folder, title: displayName(folder), slug, files });
}

// ---------- upload dates ----------
const added = await readJSON(ADDED_FILE, {});
const firstRun = Object.keys(added).length === 0;
const now = new Date().toISOString();
const allFiles = images.map((f) => f.rel);

const nextAdded = {};
for (const rel of allFiles) {
  // On the very first run every photo is "new", so fall back to the file's own date.
  nextAdded[rel] = added[rel] || (firstRun ? new Date(fileInfo.get(rel).mtimeMs).toISOString() : now);
}
if (RECORD_DATES) {
  await fs.mkdir(path.dirname(ADDED_FILE), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(nextAdded).sort(([a], [b]) => a.localeCompare(b)));
  await fs.writeFile(ADDED_FILE, JSON.stringify(sorted, null, 2) + '\n');
}

// ---------- image processing (cached) ----------
await fs.mkdir(CACHE_IMG, { recursive: true });
const metaCache = await readJSON(path.join(CACHE, 'meta.json'), {});

const photoId = (rel) => {
  const f = fileInfo.get(rel);
  return crypto.createHash('sha1').update(`${rel}|${f.size}|${f.mtimeMs}`).digest('hex').slice(0, 12);
};
const isCached = (id) => metaCache[id]?.widths.every((w) => existsSync(path.join(CACHE_IMG, `${id}-${w}.webp`)));

const todo = allFiles.filter((rel) => !isCached(photoId(rel)));
const texts = listing.filter((f) => TEXT_FILES.has(f.rel)).map((f) => f.rel);
await fetchFiles([...todo, ...texts]);

async function processPhoto(rel) {
  const src = localPath(rel);
  const id = photoId(rel);
  const m = await sharp(src).metadata();
  const [width, height] = (m.orientation || 1) >= 5 ? [m.height, m.width] : [m.width, m.height];
  const base = sharp(src, { failOn: 'none' }).rotate(); // apply EXIF orientation; metadata (GPS etc.) is stripped
  const widths = [...new Set([...WIDTHS.filter((w) => w < width), Math.min(width, WIDTHS.at(-1))])].sort((a, b) => a - b);
  for (const w of widths) {
    await base.clone().resize({ width: w, withoutEnlargement: true })
      .webp({ quality: w <= 480 ? 75 : 82 })
      .toFile(path.join(CACHE_IMG, `${id}-${w}.webp`));
  }
  const { dominant } = await sharp(path.join(CACHE_IMG, `${id}-${widths[0]}.webp`)).stats();
  metaCache[id] = { width, height, widths, color: `rgb(${dominant.r},${dominant.g},${dominant.b})` };
  console.log(`  processed ${rel}`);
}

console.log(`${allFiles.length} photos, ${todo.length} new or changed`);
await pool(todo, 3, async (rel) => {
  try { await processPhoto(rel); } catch (err) { console.warn(`  ! skipped ${rel}: ${err.message}`); }
});

// Alt text for camera-named photos: the photo's gallery, or the site title at the top level.
const galleryOf = (rel) => galleries.find((g) => g.files.includes(rel));
const fallbackAltFor = (rel) => galleryOf(rel)?.title || config.title;

function photosFor(files) {
  return files
    .map((rel) => ({ rel, id: photoId(rel) }))
    .filter((p) => metaCache[p.id])
    .map((p) => ({
      ...p, ...metaCache[p.id],
      added: nextAdded[p.rel],
      mtime: fileInfo.get(p.rel).mtimeMs,
      alt: altFromFilename(p.rel, fallbackAltFor(p.rel)),
    }))
    .sort((a, b) => b.added.localeCompare(a.added) || b.mtime - a.mtime || a.rel.localeCompare(b.rel));
}

for (const g of galleries) g.photos = photosFor(g.files);
// The front page ("Latest photos") shows every photo, from all galleries, newest first.
const main = photosFor(allFiles);

// Forget images of photos that are gone, and the downloaded originals.
const usedIds = new Set(allFiles.map(photoId));
for (const id of Object.keys(metaCache)) if (!usedIds.has(id)) delete metaCache[id];
for (const f of await fs.readdir(CACHE_IMG)) if (!usedIds.has(f.split('-')[0])) await fs.rm(path.join(CACHE_IMG, f));
await fs.writeFile(path.join(CACHE, 'meta.json'), JSON.stringify(metaCache));

// A small preview of every photo in data/previews/, with list.json saying which gallery
// each one is in and whether it still has a camera name (IMG_1234 and the like). This lets
// photos be looked at, named and sorted into galleries from the repository alone (see
// CLAUDE.md). Only CI writes these, like the upload dates.
if (RECORD_DATES) {
  const PREVIEWS = path.resolve(ROOT, 'data/previews');
  const photos = allFiles
    .filter((rel) => metaCache[photoId(rel)])
    .map((rel) => ({
      file: rel,
      gallery: galleryOf(rel)?.title || null,
      named: altFromFilename(rel, null) !== null,
      uploaded: nextAdded[rel],
      preview: `data/previews/${photoId(rel)}.jpg`,
    }))
    .sort((a, b) => b.uploaded.localeCompare(a.uploaded) || a.file.localeCompare(b.file));
  await fs.mkdir(PREVIEWS, { recursive: true });
  const keep = new Set(photos.map((p) => path.basename(p.preview)));
  for (const f of await fs.readdir(PREVIEWS)) if (f.endsWith('.jpg') && !keep.has(f)) await fs.rm(path.join(PREVIEWS, f));
  for (const p of photos) {
    const out = path.resolve(ROOT, p.preview);
    if (existsSync(out)) continue;
    const m = metaCache[photoId(p.file)];
    const src = m.widths.find((w) => w >= 640) || m.widths.at(-1);
    await sharp(path.join(CACHE_IMG, `${photoId(p.file)}-${src}.webp`)).resize({ width: 640, withoutEnlargement: true })
      .flatten({ background: '#fff' }).jpeg({ quality: 72, mozjpeg: true }).toFile(out);
  }
  const list = {
    galleries: galleries.map((g) => ({ folder: g.folder, title: g.title, photos: g.files.length })),
    photos,
  };
  await fs.writeFile(path.join(PREVIEWS, 'list.json'), JSON.stringify(list, null, 2) + '\n');
}

// ---------- HTML ----------
const assetVersion = crypto.createHash('sha1')
  .update(await fs.readFile(path.join(ROOT, 'src/style.css')))
  .update(await fs.readFile(path.join(ROOT, 'src/gallery.js')))
  .digest('hex').slice(0, 8);

const nav = [
  { title: config.mainGalleryTitle || 'Work', href: BASE, key: 'main' },
  ...galleries.map((g) => ({ title: g.title, href: `${BASE}${g.slug}/`, key: g.slug })),
];

// Link preview (Open Graph) image: the newest photo of the page as a JPEG up to 1200 px
// wide (link previews in chat apps don't all show WebP). The files are written at the end.
const previews = new Map();
const previewImage = (photos) => {
  const p = photos?.[0];
  if (!p || !ORIGIN) return null;
  const width = Math.min(1200, p.width);
  previews.set(p.id, { src: p.widths.find((w) => w >= width) || p.widths.at(-1), width });
  return { url: `${ORIGIN}${BASE}img/${p.id}-og.jpg`, width, height: Math.round(width * p.height / p.width), alt: p.alt };
};

function layout({ title, active, body, description, photos, url = '' }) {
  const img = previewImage(photos || main);
  const fullTitle = title ? `${title} — ${config.title}` : config.title;
  const link = (n) =>
    `<li><a href="${n.href}"${n.key === active ? ' aria-current="page"' : ''}>${esc(n.title)}</a></li>`;
  return `<!doctype html>
<html lang="${esc(config.language || 'en')}" data-theme="${esc(config.theme || 'light')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description || config.description || '')}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(config.title)}">
<meta property="og:description" content="${esc(description || config.description || '')}">
${ORIGIN && url !== null ? `<meta property="og:url" content="${ORIGIN}${BASE}${url}">\n<link rel="canonical" href="${ORIGIN}${BASE}${url}">` : ''}
${img ? `<meta property="og:image" content="${img.url}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${img.width}">
<meta property="og:image:height" content="${img.height}">
<meta property="og:image:alt" content="${esc(img.alt)}">
<meta name="twitter:card" content="summary_large_image">` : ''}
<link rel="icon" href="${BASE}assets/favicon.svg" type="image/svg+xml">
<link rel="icon" href="${BASE}assets/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${BASE}assets/apple-touch-icon.png">
<link rel="stylesheet" href="${BASE}assets/style.css?v=${assetVersion}">
<link rel="stylesheet" href="${BASE}assets/photoswipe.css">
</head>
<body>
<header class="sidebar">
  <div class="sidebar-top">
    <a class="brand" href="${BASE}">${esc(config.title)}${config.tagline ? `<span>${esc(config.tagline)}</span>` : ''}</a>
    <button class="menu-toggle" aria-expanded="false" aria-controls="site-nav">Menu</button>
  </div>
  <nav id="site-nav" aria-label="Main">
    <ul class="galleries">${nav.map(link).join('')}</ul>
    <ul class="pages">
      ${link({ title: 'Info', href: `${BASE}info/`, key: 'info' })}
      ${link({ title: 'Contact', href: `${BASE}contact/`, key: 'contact' })}
    </ul>
    ${config.instagram ? `<p class="social"><a href="https://instagram.com/${esc(config.instagram.replace(/^@/, ''))}" rel="me">Instagram</a></p>` : ''}
  </nav>
</header>
<main>
${body}
</main>
<footer class="site-footer">© ${new Date().getFullYear()} ${esc(config.title)}</footer>
<script type="module" src="${BASE}assets/gallery.js?v=${assetVersion}"></script>
</body>
</html>
`;
}

function galleryHTML(title, photos) {
  if (!photos.length) {
    return `<p class="empty">No photos yet. Put some in the Jottacloud folder and they will show up here.</p>`;
  }
  const items = photos.map((p, i) => {
    const ratio = +(p.width / p.height).toFixed(4);
    const largest = p.widths.at(-1);
    const largeH = Math.round(largest / ratio);
    const thumbs = p.widths.filter((w) => w <= 1600);
    const srcset = thumbs.map((w) => `${BASE}img/${p.id}-${w}.webp ${w}w`).join(', ');
    const mid = thumbs.find((w) => w >= 960) || thumbs.at(-1);
    return `<a href="${BASE}img/${p.id}-${largest}.webp" data-pswp-width="${largest}" data-pswp-height="${largeH}" style="--r:${ratio};--c:${p.color}">` +
      `<img src="${BASE}img/${p.id}-${mid}.webp" srcset="${srcset}" sizes="${Math.min(Math.round(ratio * 340), 1400)}px" ` +
      `width="${p.width}" height="${p.height}" alt="${esc(p.alt)}" ${i < 8 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></a>`;
  }).join('\n');
  // The title is only for screen readers: the sidebar already shows where you are,
  // and a visible heading would push the photos down on gallery pages.
  return `<h1 class="visually-hidden">${esc(title)}</h1>\n<div class="grid">\n${items}\n</div>`;
}

async function pageMarkdown(name) {
  for (const file of [localPath(`${name}.md`), path.join(ROOT, 'content', `${name}.md`)]) {
    if (existsSync(file)) return marked.parse(await fs.readFile(file, 'utf8'));
  }
  return '';
}

function contactExtras() {
  let html = '';
  if (config.email) html += `<p class="email"><a href="mailto:${esc(config.email)}">${esc(config.email)}</a></p>`;
  if (config.contactFormEndpoint) {
    html += `<form class="contact-form" action="${esc(config.contactFormEndpoint)}" method="POST">
  <label>Name <input name="name" autocomplete="name" required></label>
  <label>Email <input name="email" type="email" autocomplete="email" required></label>
  <label>Message <textarea name="message" rows="6" required></textarea></label>
  <button type="submit">Send</button>
</form>`;
  }
  return html;
}

async function write(rel, html) {
  const file = path.join(OUT, rel, 'index.html');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, html);
}

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(path.join(OUT, 'assets'), { recursive: true });

await write('', layout({ active: 'main', photos: main, body: galleryHTML(config.mainGalleryTitle || config.title, main) }));
for (const g of galleries) {
  await write(g.slug, layout({ title: g.title, active: g.slug, photos: g.photos, url: `${g.slug}/`, body: galleryHTML(g.title, g.photos) }));
}
await write('info', layout({ title: 'Info', active: 'info', url: 'info/', body: `<article class="prose">${await pageMarkdown('info')}</article>` }));
await write('contact', layout({
  title: 'Contact', active: 'contact', url: 'contact/',
  body: `<article class="prose">${await pageMarkdown('contact')}${contactExtras()}</article>`,
}));
await fs.writeFile(path.join(OUT, '404.html'), layout({
  title: 'Not found', active: '', url: null, body: `<article class="prose"><h1>Not found</h1><p><a href="${BASE}">Back to the gallery</a></p></article>`,
}));

// Assets
await fs.copyFile(path.join(ROOT, 'src/style.css'), path.join(OUT, 'assets/style.css'));
await fs.copyFile(path.join(ROOT, 'src/gallery.js'), path.join(OUT, 'assets/gallery.js'));
await fs.copyFile(path.join(ROOT, 'src/favicon.svg'), path.join(OUT, 'assets/favicon.svg'));
// PNG versions for browsers without SVG icons and for phone home screens.
await sharp(path.join(ROOT, 'src/favicon.svg'), { density: 300 }).resize(32, 32).png().toFile(path.join(OUT, 'assets/favicon-32.png'));
await sharp(path.join(ROOT, 'src/favicon.svg'), { density: 300 }).resize(180, 180).png().toFile(path.join(OUT, 'assets/apple-touch-icon.png'));
const psw = path.join(ROOT, 'node_modules/photoswipe/dist');
for (const f of ['photoswipe.css', 'photoswipe.esm.min.js', 'photoswipe-lightbox.esm.min.js']) {
  await fs.copyFile(path.join(psw, f), path.join(OUT, 'assets', f));
}
await fs.cp(CACHE_IMG, path.join(OUT, 'img'), { recursive: true });
for (const [id, { src, width }] of previews) {
  await sharp(path.join(CACHE_IMG, `${id}-${src}.webp`)).resize({ width }).flatten({ background: '#fff' })
    .jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(OUT, 'img', `${id}-og.jpg`));
}
await fs.writeFile(path.join(OUT, '.nojekyll'), '');

console.log(`Done: ${galleries.length} galleries, ${allFiles.length} photos (${todo.length} newly processed) -> dist/`);
if (RCLONE_SOURCE) await fs.rm(DOWNLOADS, { recursive: true, force: true });
