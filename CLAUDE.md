# Anderzen photography site

Static portfolio built from the Jottacloud folder `jotta:Portfolio` by GitHub Actions and
published to https://anderzen.fi. See README.md for how it works. The front page, "Latest
photos", shows every photo, newest first; each top-level folder is also a gallery of its own.

## Naming and sorting photos ("name the new photos", "sort the photos")

1. `git pull`, then read `data/previews/list.json`. `galleries` lists the gallery folders;
   `photos` lists every photo, newest first, with its `gallery` (null = top level only),
   `named` (false = still a camera name like IMG_1234, R0004465, PXL_...) and a `preview`
   image in `data/previews/`. The publish run updates it up to 30 min after an upload.
2. Look at the previews you need: for "name the new photos", those with `named: false`; for
   sorting, those to be placed. Suggest names and/or galleries:
   - Names: what is in the photo, in plain English, lower case, words joined by hyphens, e.g.
     `lone-walker-on-the-ice`. No guessing of places or people's names; the owner may add them.
     The name is the photo's alt text on the site.
   - Galleries: prefer the existing ones in `galleries`; suggest a new one only when several
     photos share a theme. A number in front of a folder (`01 Winter`) only sets the order.
   Show the suggestions as a table and wait for approval.
3. Write the approved changes to `data/renames.txt`, one photo per line, using `file` from the list:
   ```
   R0004465.jpg -> crowd-meeting-santa            rename, stays in its folder
   R0004465.jpg -> Winter/crowd-meeting-santa     rename and move to the Winter gallery
   R0004465.jpg -> Winter/                        move, keep the name
   01 Winter/DSC00439.jpg -> /                    move to the top level, keep the name
   ```
   A gallery can be given without its number ("Winter" finds "01 Winter"); an unknown folder
   is created as a new gallery. The extension is kept automatically.
4. Commit it **on `main`** and push to `main`. That starts the "Rename photos" workflow, which
   renames and moves the files in Jottacloud, keeps their upload dates (so the order on the
   site does not change), removes `data/renames.txt` and publishes the site. If pushing to
   `main` is not allowed, open a pull request into `main`; merging it starts the workflow.
5. Check the run (Actions → Rename photos). Lines that failed stay in `data/renames.txt` with the
   reason after `# failed:`; fix them and push again.

## Rules

- Rename and move photos only through this workflow, never with rclone directly: a renamed or
  moved photo counts as a new upload and jumps to the top unless its date in `data/added.json`
  moves with it, which the workflow does. (The owner renaming a brand-new photo in the
  Jottacloud app is fine.)
- Never use or copy the Jottacloud login (`RCLONE_CONFIG` secret). Jottacloud logins rotate:
  two copies of one login log each other out. Only the workflows use it.
- `data/added.json` and `data/previews/` are written by the workflows; don't edit them by hand.
