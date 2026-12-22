# Cloudflare Pages + GitHub OAuth Setup

The contribution portal in `docs/index.html` uses Cloudflare Pages Functions in `functions/api/` to authenticate with GitHub and submit Issues and fork-based Pull Requests against `Ducthinh2014123/apt-everywhere` without exposing secrets or tokens to the browser.

## 1. Create a GitHub OAuth App (or GitHub App)

1. Open GitHub **Settings -> Developer settings -> OAuth Apps -> New OAuth App**.
2. Set:
   - **Application name:** `apt-everywhere`
   - **Homepage URL:** `https://<your-pages-domain>` (e.g. `https://apt-everywhere.pages.dev`)
   - **Authorization callback URL:** `https://<your-pages-domain>/api/auth/callback`
3. Generate a **Client Secret** and note the **Client ID**.

If using a **GitHub App** instead of an OAuth App, enable User-to-Server OAuth with least-privilege repository permissions:
- **Issues:** Read and write
- **Contents:** Read and write (for fork branches and file commits)
- **Pull requests:** Read and write

## 2. Configure Cloudflare Pages

In **Cloudflare Dashboard -> Workers & Pages -> `apt-everywhere` -> Settings**:

1. **Build & deployments:**
   - **Production branch:** `main`
   - **Build command:** *(empty)*
   - **Build output directory:** `docs`
   - Cloudflare Pages automatically deploys `functions/` alongside `docs/`.
2. **Environment variables** (set for Production and Preview):
   - `GITHUB_CLIENT_ID` (Plaintext or Secret)
   - `GITHUB_CLIENT_SECRET` (Secret)
   - `SESSION_SECRET` (Secret — generate with `openssl rand -hex 32`)

## 3. Security Model

- `access_token` is encrypted with AES-GCM (derived from `SESSION_SECRET`) inside an `HttpOnly; SameSite=Lax; Secure` cookie (`gh_session`). It is never returned to frontend JavaScript.
- OAuth `state` is HMAC-SHA256 signed in `gh_oauth_state` and verified on `/api/auth/callback`.
- `/api/issue` and `/api/pr` hardcode `Ducthinh2014123/apt-everywhere` on the server, validate path characters and extensions, and enforce a 256 KB upload limit.
