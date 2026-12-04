# NS Home Cleaning — Website + Admin Gallery

This package combines the admin-enabled website with the original site's image assets.
The public site is `index.html`; the admin page is `admin.html`. The API runs on Cloudflare
Workers, gallery metadata is stored in Cloudflare D1, and uploaded media is stored in Cloudinary.
No browser localStorage/sessionStorage is used.

## 1. Website files
Keep this structure when publishing to GitHub Pages:

```text
index.html
admin.html
images/
  Logo.png
  ...cleaning-service images...
robots.txt
sitemap.xml
```

Publish the contents of this folder to the root of the GitHub repository's `main` branch.
Do not delete the `images/` folder. The website uses it for the logo and fallback gallery.

Public website:
https://shivappaofficial.github.io/N-S-HOME-CLEANING-SERVICE/

Admin:
https://shivappaofficial.github.io/N-S-HOME-CLEANING-SERVICE/admin.html

## 2. Cloudflare Worker configuration

Deploy `worker.js` to the existing Worker named `ns-home-cleaning-api`.
The D1 binding must be named `DB` and point to `ns-home-cleaning-db`.

Set these Worker Production variables/secrets in Cloudflare > Workers & Pages > ns-home-cleaning-api
> Settings > Variables and Secrets:

Plain text variables:
- `CLOUDINARY_CLOUD_NAME` = your Cloudinary cloud name
- `ADMIN_USERNAME` = `Vishnu` (or your preferred username)
- `ALLOWED_ORIGINS` = `https://shivappaofficial.github.io`

Secrets (never put these in this repository):
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `ADMIN_PASSWORD` (choose a new, unique strong password; do not reuse the password previously shared in chat)
- `SESSION_SECRET` (generate a random secret locally; do not share it)

For local testing, temporarily add these origins to `ALLOWED_ORIGINS` as well:
`http://127.0.0.1:5500,http://localhost:5500`
Remove them after local testing if not needed.

Run the SQL in `schema.sql` once against the D1 database if the `gallery` table does not already exist.

After saving Worker settings, deploy the complete `worker.js` code. Do not publish Cloudinary API secrets in HTML, JavaScript, GitHub, or chat.

## 3. Test the API

Open:
https://ns-home-cleaning-api.shivuyk57.workers.dev/api/health

Expected response:
```json
{"ok":true,"service":"NS Home Cleaning API"}
```

If it returns `Not found`, the Worker code has not been deployed to that Worker.
If it returns an origin/CORS error from the website, check `ALLOWED_ORIGINS` exactly.

## 4. Run the website locally on Windows

Do not open `index.html` as a `file:///` URL. Use a local web server.

Option A — Python (does not require Node.js):
1. Open CMD in this folder.
2. Run:
   `py -m http.server 5500`
3. Open:
   `http://127.0.0.1:5500/`
   Admin:
   `http://127.0.0.1:5500/admin.html`

Option B — VS Code Live Server:
1. Open this folder in VS Code.
2. Install/enable the Live Server extension.
3. Right-click `index.html` > Open with Live Server.

For admin login locally, add `http://127.0.0.1:5500` to `ALLOWED_ORIGINS` in Cloudflare.
The Node.js command is not required for running the static website.

## 5. Upload and gallery flow
1. Open `admin.html`.
2. Sign in using the username/password configured in Worker secrets.
3. Select one image or video, add a title, and upload.
4. The Worker issues a short-lived Cloudinary signature.
5. The browser uploads directly to Cloudinary; the Worker stores the media metadata in D1.
6. The public `index.html` loads the D1 gallery. If the API is unavailable or the gallery is empty, it keeps the original sample gallery.

The admin token exists only in page memory. Refreshing admin.html signs you out.

## 6. GitHub deployment (safe replacement)
Before replacing the old website, create a backup branch on GitHub or clone/download the current repository.
Then publish all files in this package (including `images/`) to the repository root and push to `main`.
Do not use `git push --force` for this workflow.

## Troubleshooting
- `Failed to fetch`: check that the Worker is deployed, `/api/health` works, and `ALLOWED_ORIGINS` contains the exact website origin.
- `Admin secrets are not configured`: set all four required admin/session and Cloudinary secrets/variables.
- `no such table: gallery`: run `schema.sql` on the bound D1 database.
- Logo or gallery photos missing: ensure the `images/` folder is at the same repository level as `index.html`.
