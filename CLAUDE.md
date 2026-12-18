# Anderzen photography site

Static portfolio built from the Jottacloud folder `jotta:Portfolio` by GitHub Actions and
published to https://anderzen.fi. See README.md for how it works.

## Naming new photos ("name the new photos")

Photos are uploaded with camera names (IMG_1234, R0004465, PXL_...). Their file name is the
photo's alt text on the site, so they should get short descriptive names.

1. `git pull`, then read `data/unnamed/list.json`: every photo still under a camera name, newest
   first, with a preview image (`preview`) in `data/unnamed/`. If it is empty or missing, there is
   nothing to name. The list is updated by the publish run up to 30 min after an upload.
2. Look at each preview and suggest a name: what is in the photo, in plain English, lower case,
   words separated by hyphens, e.g. `lone-walker-on-the-ice`. No guessing of places or people's
   names; the owner may add them. Show the suggestions as a table and wait for approval.
3. Write the approved names to `data/renames.txt`, one per line, using `file` from the list:
   ```
   R0004465.jpg -> crowd-meeting-santa
   01 Winter/DSC00439.jpg -> forested-mountain-valley
   ```
   The extension and the folder are kept automatically.
4. Commit it **on `main`** and push to `main`. That starts the "Rename photos" workflow, which
   renames the files in Jottacloud, keeps their upload dates (so the order on the site does not
   change), removes `data/renames.txt` and publishes the site. If pushing to `main` is not
   allowed, open a pull request into `main`; merging it starts the workflow.
5. Check the run (Actions → Rename photos). Lines that failed stay in `data/renames.txt` with the
   reason after `# failed:`; fix them and push again.

## Rules

- Rename photos only through this workflow, never with rclone directly: a renamed photo counts
  as a new upload and jumps to the top unless its date in `data/added.json` moves with it, which
  the workflow does. (The owner renaming a brand-new photo in the Jottacloud app is fine.)
- Never use or copy the Jottacloud login (`RCLONE_CONFIG` secret). Jottacloud logins rotate:
  two copies of one login log each other out. Only the workflows use it.
- `data/added.json` and `data/unnamed/` are written by the workflows; don't edit them by hand.
