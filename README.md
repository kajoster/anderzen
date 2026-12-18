# Photography portfolio

A simple, fast portfolio site that builds itself from a folder in Jottacloud.

- **To add a photo, drop it in the folder.** The site checks the folder every 30 minutes and publishes new photos on its own.
- Newest uploads come first.
- Each subfolder becomes a gallery in the sidebar. The sidebar also links to **Info** and **Contact**.
- Click or tap a photo to open it in a lightbox. You can zoom with pinch, double-tap, the scroll wheel or a click, and move between photos by swiping or with the arrow keys.
- Photos are resized and converted to WebP. Location and camera data are removed before anything goes online.

## How the folder becomes the site

```
Portfolio/                    ← your Jottacloud folder
├── sunrise.jpg               ← photos here are only on the front page
├── 01 Landscapes/            ← a gallery called "Landscapes"
│   └── fjord.jpg
├── 02 Portraits/             ← "Portraits", listed after Landscapes
│   └── ...
├── info.md                   ← optional: text for the Info page
└── contact.md                ← optional: text for the Contact page
```

- **Galleries** are listed alphabetically. A number at the start of a folder name, like `01 `, only sets the order and is not shown.
- **The front page** ("Latest photos") shows every photo, from all galleries and the top level, newest first.
- **Order:** newest upload first. The upload date is when the site first saw the photo in the folder, not the date in the file. When you first set the site up, the file dates are used so your existing photos keep a sensible order.
- **Removing a photo:** delete it from the folder. **Moving** a photo to another gallery or **renaming** it in Jottacloud counts as a new upload, so it goes to the top. To avoid that, use *Renaming and moving photos* below.
- Files and folders whose names start with `_` or `.` are ignored, so you can keep drafts in a `_drafts` folder.
- Supported formats: JPG, PNG, WebP, TIFF and AVIF. HEIC is not supported, so export those as JPG.
- Alt text comes from the file name. `misty-fjord.jpg` becomes "misty fjord". Camera names like `IMG_1234` are replaced by the gallery name.

## One-time setup

The site runs for free on GitHub Pages. A GitHub Action checks your Jottacloud folder, builds the site and publishes it.

### 1. Make the Jottacloud folder

Create a folder, for example `Portfolio`, in Jottacloud and put a few photos in it.

### 2. Give GitHub read access to Jottacloud

This uses [rclone](https://rclone.org), a well-known open-source tool that supports Jottacloud. You do this once, on your own computer.

1. Install rclone. On a Mac: `brew install rclone`. On Windows: `winget install Rclone.Rclone`. Otherwise see [rclone.org/install](https://rclone.org/install/).
2. Run `rclone config` and answer:
   - `n` (new remote), name: **`jotta`**
   - Storage: **`jottacloud`**
   - Choose standard authentication. When asked for a *personal login token*, create one in Jottacloud under **Settings → Security**, at <https://www.jottacloud.com/web/secure>, and paste it in.
   - Accept the default device and mountpoint, unless your folder lives inside a folder synced by the Jottacloud desktop app. In that case, say yes to the advanced device setup and pick the **Sync** mountpoint.
3. Check that it works. This should list your photos:
   ```sh
   rclone lsf jotta:Portfolio
   ```
4. Print the configuration:
   ```sh
   rclone config show jotta
   ```
   Copy everything it prints, including the `[jotta]` line.
5. In this repository on GitHub, go to **Settings → Secrets and variables → Actions → New repository secret**. Name it **`RCLONE_CONFIG`** and paste the configuration as its value.

If your folder isn't called `Portfolio`, add a *variable* (same page, **Variables** tab) named `RCLONE_SOURCE`, with a value like `jotta:Photos/Website`.

### 3. Recommended: let the login renew itself

rclone renews its Jottacloud login token when the token gets old. If you want GitHub to save the renewed token so you never have to repeat step 2:

1. Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Limit it to this repository and give it only **Secrets: Read and write**.
2. Save it as another repository secret named **`SECRETS_TOKEN`**.

Without this, the sync may stop working at some point. If that happens, the action's log shows a login error, and you fix it by repeating step 2.

### 4. Turn on GitHub Pages

1. Go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
2. Go to the **Actions** tab, open **Sync photos & publish**, and click **Run workflow**.

After a couple of minutes, the site is live at `https://<your-username>.github.io/<repository>/`. To use your own domain, such as `anderzen.no`, add it under **Settings → Pages → Custom domain**.

> GitHub Pages is free for public repositories. If you'd like the repository to stay private, Pages needs a paid GitHub plan. Your original photos never go into the repository either way. Only the resized web versions are published.

## Renaming and moving photos

A photo's file name is its description on the site (its alt text), so camera names like `R0004465.jpg` are worth replacing. To rename photos or move them between galleries without changing their order:

1. Add a file `data/renames.txt` to this repository, one photo per line:
   ```
   R0004465.jpg -> crowd-meeting-santa            rename, stays in its folder
   R0004465.jpg -> Winter/crowd-meeting-santa     rename and move to the Winter gallery
   R0004465.jpg -> Winter/                        move, keep the name
   01 Winter/DSC00439.jpg -> /                    move to the top level, keep the name
   ```
   A gallery can be given without its number: `Winter` finds `01 Winter`. A folder that doesn't exist yet becomes a new gallery. The extension is kept.
2. Commit it to `main`. The **Rename photos** action renames and moves the files in Jottacloud, moves their upload dates along, removes the list and publishes the site.

Lines that fail stay in the list with the reason. Every photo has a small preview in [`data/previews/`](data/previews/), and `list.json` there says which gallery it's in and whether it still has a camera name. The publish action keeps these up to date.

A Claude Code session on this repository (also from the mobile app) can do all of this: ask it to *name the new photos* or *sort the photos into galleries*. The steps it follows are in [`CLAUDE.md`](CLAUDE.md). It suggests names and galleries for you to approve, and never touches the Jottacloud login: only the actions use it.

## Changing the site

- **Name, tagline, email, Instagram, light or dark theme:** edit [`site.config.json`](site.config.json).

  | Setting | What it does |
  | --- | --- |
  | `title`, `tagline` | Shown at the top of the sidebar |
  | `mainGalleryTitle` | Name of the front page (all photos) in the sidebar |
  | `theme` | `"light"` or `"dark"` |
  | `email` | Shown on the Contact page |
  | `instagram` | Your handle, for example `"anderzen"`. Adds a link in the sidebar |
  | `contactFormEndpoint` | Optional. A [Formspree](https://formspree.io) (or similar) form URL. Adds a contact form |

- **Info and Contact text:** edit `info.md` / `contact.md` in your Jottacloud folder, or [`content/`](content/) here. The Jottacloud version wins if both exist. These files use Markdown: `**bold**`, `[link](https://…)`, and blank lines between paragraphs.
- **Look:** everything is in [`src/style.css`](src/style.css). `--row-h` sets how tall the photo rows are.

## Previewing on your own computer

```sh
npm install
PHOTOS_DIR=/path/to/a/folder/of/photos npm run dev     # local folder
RCLONE_SOURCE=jotta:Portfolio npm run dev              # straight from Jottacloud
```

Then open <http://localhost:4173>.

## How it works

`.github/workflows/deploy.yml` runs every 30 minutes:

1. It lists the Jottacloud folder with rclone. If nothing changed since the last publish, it stops there, which takes a few seconds.
2. Otherwise, it downloads **only new photos** and resizes them to four sizes. Photos it has already processed are kept in the GitHub Actions cache.
3. It writes newly seen upload dates to `data/added.json`, and a small preview of every photo to `data/previews/`, and commits them. **Don't edit them by hand.**
4. It builds plain HTML pages in `dist/` with `scripts/build.mjs` and publishes them to GitHub Pages.

The lightbox is [PhotoSwipe](https://photoswipe.com) (MIT licence).
