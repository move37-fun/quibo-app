# Vercel: develop (test) vs main (live) websites

This doc describes how to get a **test** web deployment for the `develop` branch (e.g. `develop.wandr.guide`) and keep **production** (e.g. `www.wandr.guide`) for the `main` branch only.

## Desired workflow

| Branch   | Web URL              | When it updates        |
|----------|----------------------|-------------------------|
| `develop`| `develop.wandr.guide`   | Every push to `develop` |
| `main`   | `www.wandr.guide`    | Every push to `main` (e.g. after merging develop → main) |

So you can try changes on the test site before merging to main; once merged, the live site updates.

**This project uses Option A (custom environment):** one Vercel project, Production = `main` → www.wandr.guide, and a custom **test** environment with branch `develop` → develop.wandr.guide (subdomain matches the branch name).

## Prerequisites

- Your Vercel project is connected to the GitHub repo (`gabrielguerin/wandr-app`).
- Production branch in Vercel is set to **main** (so only pushes to `main` update the production domain). Check in **Project Settings → Git → Production Branch**.

## Option A: Vercel Custom Environment (Pro / Enterprise)

If you're on **Vercel Pro or Enterprise**, use a custom environment with branch tracking and a dedicated domain:

1. In the Vercel project: **Settings → Environments**.
2. Click **Create Environment**.
3. **Name:** e.g. `test` or `preview`.
4. **Branch tracking:** set to `develop` so every push to `develop` deploys to this environment.
5. **Domain:** attach a domain, e.g. `develop.wandr.guide` (add the domain in **Settings → Domains** for this project, then assign it to the custom environment).
6. Save. From then on, pushes to `develop` deploy to `develop.wandr.guide`; pushes to `main` continue to deploy to `www.wandr.guide`.

**DNS:** Add a CNAME record for `develop.wandr.guide` pointing to `cname.vercel-dns.com` (or the target Vercel shows in the Domains panel).

## Option B: Two Vercel projects (any plan)

Use two projects, each with its own production branch and domain:

1. **Project 1 (production)**  
   - Repo: same `wandr-app`.  
   - Production branch: `main`.  
   - Domain: `www.wandr.guide` (and optionally `wandr.guide`).

2. **Project 2 (test)**  
   - Repo: same `wandr-app` (import again or duplicate project).  
   - Production branch: `develop`.  
   - Domain: `develop.wandr.guide`.

Each project only has one “production” branch, so:
- Pushes to `main` → only Project 1 deploys → `www.wandr.guide`.
- Pushes to `develop` → only Project 2 deploys → `develop.wandr.guide`.

**Environment variables:** Configure test Supabase (and any other test keys) in Project 2’s env vars so the test site uses wandr-test; keep live env vars in Project 1 for wandr-live.

## Option C: Single project, alias develop via CLI (any plan)

If you stay on a single project and don’t use a custom environment:

- **Production:** `main` → `www.wandr.guide` (unchanged).
- **Preview:** every push to `develop` gets a unique preview URL (e.g. `wandr-app-xxx.vercel.app` or a preview suffix).

You can then use the [Vercel CLI](https://vercel.com/docs/cli) (e.g. from GitHub Actions) to **alias** the latest `develop` deployment to `develop.wandr.guide`:

```bash
# After a deploy triggered by develop, alias that deployment to develop.wandr.guide
vercel alias set <deployment-url> develop.wandr.guide
```

This requires automating the deploy (or using the deployment URL from the Vercel API) and running the alias command; it’s more work than Option A or B.

## Other options

- **Free plan (no custom environments):** Option B (two Vercel projects) gives a stable `develop.wandr.guide` for `develop` and `www.wandr.guide` for `main`.
- Option C (single project + CLI alias) is possible but more manual; see above.

## Verify current behavior

1. In Vercel: **Project Settings → Git** → confirm **Production Branch** is `main`. Then only pushes to `main` should update the production domain (`www.wandr.guide`).
2. If today every push to `develop` and `main` updates the same live site, production branch may be set to “all” or to `develop`; set it to `main` so that only `main` updates the live site.

## Summary

| Goal                         | Action (Option A) |
|------------------------------|-------------------|
| Live site = main only        | Set Production Branch to `main` in Vercel. |
| Test site = develop          | Create a **test** environment with branch `develop` and domain `develop.wandr.guide`. |
| DNS for test                 | CNAME `develop.wandr.guide` → `cname.vercel-dns.com` (or value from Vercel Domains). |

---

## Implementation checklist

Use this to set up the workflow. Env values come from your `.env.development` / `.env.production` (or Supabase Dashboard); see [Supabase environments](supabase-environments.md).

### 1. Verify production (main) only

- [ ] Vercel → **Project Settings → Git** → **Production Branch** is `main`.
- [ ] Production domain is `www.wandr.guide` (and optionally `wandr.guide`). Only pushes to `main` should update this deployment.

### 2. Environment variables (test vs live)

The app needs these at **build time** (Expo embeds them for web). Set them per deployment so the test site uses wandr-test and the live site uses wandr-live.

| Variable | Test (develop) | Production (main) |
|----------|----------------|--------------------|
| `EXPO_PUBLIC_SUPABASE_URL` | wandr-test URL (e.g. `https://uacoigdzgexgpvyhwgxz.supabase.co`) | wandr-live URL (e.g. `https://diajrtolyxpzqefcffhg.supabase.co`) |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | wandr-test publishable key | wandr-live publishable key |
| `EXPO_PUBLIC_APP_ENV` | `development` | `production` |

In the project’s **Settings → Environment variables**, add the three variables and scope them by environment: assign **wandr-test** values to the **test** environment only, and **wandr-live** values to **Production** only.

### 3. Test site (develop → develop.wandr.guide) — Option A

- [ ] **Settings → Environments** → **Create Environment**.
- [ ] **Name:** `test` (or `preview`).
- [ ] **Branch:** set to `develop` so every push to `develop` deploys to this environment.
- [ ] **Settings → Domains** → Add domain `develop.wandr.guide`, then assign it to the **test** environment.
- [ ] Ensure env vars for the **test** environment are set (see table in §2).

### 4. DNS

- [ ] At your DNS provider, add a CNAME record: `develop.wandr.guide` → `cname.vercel-dns.com` (or the target Vercel shows under **Settings → Domains** for this project).

### 5. Confirm behavior

- [ ] Push to `develop` → only the test deployment updates (e.g. `develop.wandr.guide`).
- [ ] Push to `main` → only the production deployment updates (`www.wandr.guide`).
- [ ] Test site loads and uses wandr-test (e.g. sign in with a test account); live site uses wandr-live.
