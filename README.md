# Team Performance Dashboard

A static, mobile-first KPI dashboard for one team. It runs on GitHub Pages and
needs no server. The data comes from the team's monthly KPI Excel file.

Beginner guide in Bangla: **GUIDE_BN.md**

## What is in this folder

| Path | What it is |
|---|---|
| `index.html`, `assets/`, `manifest.webmanifest`, `.nojekyll` | The website |
| `assets/js/config.js` | **The only file you normally edit**: team name, logo, colours, logins, GitHub repo and animation settings |
| `data/dashboard.json` | The published data. The website reads this file. **Update Data** replaces it. |
| `photos/` | Agent photos named `<EmployeeID>.jpg` (face-centred squares), `team-leader.jpg` and `list.json` |
| `tools/` | Optional helper scripts for developers (Node / Python). Not needed to run the site. |

## How the data gets updated

1. An admin logs in and presses **⬆ Update Data**.
2. They choose the KPI Excel file and type its password.
3. The browser decrypts and reads the file on the device. Nothing is uploaded at this stage.
4. A progress log and a preview appear: month, "data up to", number of agents and warnings.
5. The admin chooses one of two actions:
   - **Confirm & publish for everyone** writes `data/dashboard.json` to this GitHub repository through the GitHub API, using a fine-grained token.
   - **View on this device only** shows the new data on this device without publishing.
6. GitHub Pages refreshes in about 1–2 minutes, and every user sees the new data.

Notes:

- **The Excel password is never stored**, in the browser or anywhere else.
- The GitHub token is saved on the admin's device only. It is encrypted with AES-GCM, using a key derived from the Excel password.
- Wrong password, a missing sheet or an unrecognised layout each show a clear error.

### How the Excel file is read

- Sheets and columns are found **by their header text**, not by fixed positions.
- Agents are matched **by Employee ID**.
- Every score, target and slab comes from the workbook itself:
  - values are taken from the KPI sheet;
  - scoring rules are read from the KPI sheet's own formulas.
- Huge raw sheets (the raw `CFS` sheet) are skipped. **No customer-level data is published.**

## Logins

| Who | User | Password |
|---|---|---|
| Admin (only one) | `Team Mirafresco` | `0000` |
| Agent | Genex ID, e.g. `genex.nusrat9` (or `nusrat9`) | `1234` |
| Agent 20309665 (own password) | `genex.nahidaaa` or `20309665` | `N@hida` (1234 does not work for this agent) |
| Agent without a Genex ID in the Excel | Employee ID | `1234` |

You can change all of these in `assets/js/config.js`.

### Honest security note

**The login is only a screen gate.**

- This is a static website. Anyone who has the link can open `data/dashboard.json`, or read `config.js`, and see all the data and the passwords.
- On free GitHub, a GitHub Pages site is **public**, even if the repository is private.
- What really protects **publishing** is the GitHub token. Only someone with a token that can write to this repository can change the data.
- Agent photos in `photos/` are just as public: anyone with the link can open them.
- The published data holds agent names, Employee IDs, Genex IDs and KPI results. It holds no customer numbers or call-level data.

**Recommended private deployment.** Keep the repository private and serve it with
**Cloudflare Pages + Cloudflare Access**. Access is free for small teams and adds a
real email-code login in front of the whole site, including the JSON. The
Update Data button keeps working, because it writes to the GitHub repository and
Cloudflare redeploys automatically.

## Second team

1. Copy the whole repository into a new repository.
2. In the new repository, replace `assets/img/logo.jpg` and `logo-sm.jpg` with the second team's logo. You can also replace the icons.
3. Edit `assets/js/config.js`:
   - `teamName`
   - `colors`
   - `admins`
   - `agentPassword` and `agentPasswords` (per-agent passwords)
   - `github.repo`
4. Turn on GitHub Pages in the new repository.

Each team then has its own link and its own data file.

## Animation

The page-change animation is a sci-fi logo glow in the middle of the screen
with a flock of sparrows. You can change it in `config.js`:

```js
transition: { logoGlowMs: 1000, sparrows: 25, slowMotion: true }
```

The drawing code is in `assets/js/fx.js`. If the phone has *Reduce motion* turned on,
the animation is skipped.

## Developer tools (optional)

```bash
npm install xlsx@0.18.5 fflate@0.8.2

# Build data/dashboard.json from the Excel file, using the same parser as the browser
node tools/build-data.js KPI.xlsx <password>

# Independent check of every number against the workbook
pip install openpyxl
python3 tools/verify_data.py <decrypted.xlsx> data/dashboard.json

# Photos: a ZIP or folder of <EID>.jpg (+ "Team Leader.jpg") -> 512 px face-centred squares + photos/list.json
# (face detection needs: pip install opencv-python-headless pillow; --center EID=x,y,side sets a crop by hand)
python3 tools/prepare_photos.py photos.zip photos

# Headless browser test, all roles and pages (needs playwright)
node tools/e2e_test.js http://localhost:8000 KPI.xlsx <password> data/dashboard.json shots
```

Third-party libraries:

- SheetJS 0.18.5 (Apache-2.0)
- fflate (MIT)

Their licences are in `assets/vendor/`.
