# SPA Preview Proxy

Cloudflare Worker that proxies `<branch>.uday.prossimatech.com` to the corresponding Cloudflare Pages preview deployment at `<branch>.app-uday-tt.pages.dev`.

This allows testing SPA branches on a `.uday.prossimatech.com` subdomain so that cookies (auth, sessions) are sent to the API.

## How it works

```
Browser → uday.prossimatech.com → CF Worker → my-branch.app-uday-tt.pages.dev
                                          ↑
                                cookies on .uday.prossimatech.com are sent ✅
```

The `*.uday.prossimatech.com` DNS record and Zero Trust access policy are managed in `uday-infra` (Terraform). The Worker is deployed separately via Wrangler.

## Deploy

```bash
npm install
npx wrangler login   # one-time
npx wrangler deploy
```

## Local dev

```bash
npx wrangler dev
```
