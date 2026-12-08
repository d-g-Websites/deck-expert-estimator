# Deck Expert Estimator

Internal field-estimator + AI visualizer for **Chicago Deck Expert**, with
Housecall Pro (HCP) sync. Built on the same proven stack as the Concrete Shield
Coatings app (Node 22 + Express + SQLite), extended for a multi-structure,
multi-service business.

## What it does

- **Home** → two actions: **New Estimate** and **Visualizer**.
- **New Estimate** → pick a structure: **Deck · Porch · Fence · Pergola · Gazebo**.
  Deck has the full workflow today; the others are stubbed "coming soon" and will
  reuse the same pattern.
- **Deck estimate** → customer info, service (stain/seal), opacity (clear →
  solid), wood type, prep level, measurements (surface sq ft, railing lf, stairs),
  extra line items, discount → live total → save → **Send to Housecall Pro**.
- **Visualizer** → snap/upload a deck photo, pick a stain/seal finish, get a
  photorealistic AI preview (OpenAI `gpt-image-1`).

## Stack

- Node 22, Express 5 (ESM), `better-sqlite3`, `multer`, `sharp`, `openai`.
- Single shared-password login (`express-session`). No per-user accounts.
- SQLite file DB in `data/` (gitignored). Photos in `uploads/` (gitignored).

## Pricing

All prices live in **`pricing.js`** — edit the numbers there, no other changes
needed. The current values are **placeholders**. The deck model is:

```
surface  = rate(service, opacity, wood) * sqft * prepMultiplier
railing  = railing_lf_rate[service] * railing_lf
stairs   = stairs_each * steps
+ extra line items - discount
```

Each saved estimate freezes its price breakdown (`pricing_snapshot`) so editing
rates later doesn't change historical estimates.

## Configuration

Copy `.env.example` → `.env`:

| Var | Required | Purpose |
|-----|----------|---------|
| `APP_PASSWORD` | ✅ | Shared login password |
| `SESSION_SECRET` | ✅ | Cookie signing (`openssl rand -hex 32`) |
| `OPENAI_API_KEY` | optional | Enables the Visualizer |
| `HCP_API_KEY` | optional | Enables Housecall Pro sync (HCP **MAX** plan) |
| `HCP_API_BASE` | optional | Defaults to `https://api.housecallpro.com` |
| `HCP_AUTH_SCHEME` | optional | `Bearer` (default) or `Token` |
| `CRM_API_URL` | optional | Team app address, e.g. `https://chicagodeckexpert.com/admin/api/estimator` |
| `CRM_API_KEY` | optional | Shared key: the same value as `ESTIMATOR_API_KEY` in the team app |
| `PUBLIC_URL` | optional | This app's own address, for the link back from the team app |
| `PORT` | optional | Defaults to `3000` |

The app runs fine without `OPENAI_API_KEY`/`HCP_API_KEY`/`CRM_API_*` — those
features just show as disabled.

## Run locally

```bash
npm install
cp .env.example .env   # set APP_PASSWORD and SESSION_SECRET
npm start              # http://127.0.0.1:3000
```

## Deploy (existing VPS, new subdomain)

Mirrors the CSC app. App binds to `127.0.0.1:3000`; nginx terminates TLS for
`estimator.chicagodeckexpert.com` and proxies to it.

1. Clone to `/var/www/deck-expert-estimator`, `npm install --omit=dev`, create `.env`.
2. `cp deploy/estimator-app.service /etc/systemd/system/` → edit paths → `systemctl enable --now estimator-app`.
3. `cp deploy/nginx-estimator.conf /etc/nginx/sites-available/` → symlink → `certbot --nginx -d estimator.chicagodeckexpert.com` → `nginx -t && systemctl reload nginx`.

> Resource footprint is light (small Node process + SQLite; AI is offloaded to
> OpenAI). It coexists comfortably with other small apps on the same box.

## Team app (the dashboard)

With `CRM_API_URL` and `CRM_API_KEY` set, the push buttons send to the team app
(the Chicago Deck Expert dashboard) instead of Housecall Pro. `crm.js` holds all
of it:

- **What is sent.** The customer (name, phone, email, address), the estimate
  with the same line items and descriptions `buildLineItems()` makes for
  Housecall Pro (the discount line becomes the estimate's discount there), and
  the original photos. AI renders are not sent.
- **What the app does with it.** It matches the customer by phone or email (or
  creates one), files the estimate as a draft under the customer's open
  project, on the estimate visit when one is booked, and the photos become
  that visit's "before" pictures. It answers with the estimate number and a
  link, which the estimate page shows ("open it there").
- **Sending again** updates the draft in the app. Once the office has sent
  that estimate to the customer, a new draft is made beside it. Photos that
  are already there are not added twice.
- **Multi-area jobs** send one estimate for each area; the app keeps them in
  the same project.
- `GET /api/crm/test` (signed in) says whether the address and key work.

The Housecall Pro code is unchanged. Without `HCP_API_KEY` it stays off, and
with the team app connected its disabled button is not shown.

## Housecall Pro notes

`hcp.js` contains all HCP logic: it upserts the customer (search-then-create to
avoid duplicates), then creates an estimate with line items. HCP's exact estimate
payload can vary by account — verify the first real push and adjust `hcp.js` if
HCP returns a validation error.

## Roadmap

- [ ] Fill in real deck pricing in `pricing.js`.
- [ ] Add real stain reference photos to `public/swatches/`.
- [ ] Adapt the deck workflow to Porch / Fence / Pergola / Gazebo.
- [ ] Verify the HCP estimate payload against the live account.
