# OneSpends

**[繁體中文](README.md) | [English](README.en.md)**

All your spends in one place — just need a glance.

Local-first receipt OCR → dashboard. Live at https://onespends.dawnstudio.app

## Layout

- Site root = the static PWA exactly as deployed (no framework, no build step): landing `index.html`, app `app.html`, OCR + parser + sync client under `js/`, vendored offline OCR engines under `vendor/` (Tesseract + PP-OCRv5), tests under `tests/`.
- `worker/` = the cloud-sync backend (Cloudflare Worker + D1): magic-link auth via `@dawn-studio/auth`, schema in `worker/schema.sql`, deploy via `worker/tools/deploy-worker.py`. See `worker/ARCHITECTURE.md`.

## Deploy

The site: push to `main`, and Cloudflare Pages deploys it. Never direct-upload: that puts old files over the live site (it happened on 2026-12-28). The backend: the Worker deploy script.

After a deploy that touches receipt scanning, run `scripts/live-scan.mjs` (`node scripts/live-scan.mjs`): it scans two generated receipts with the real OCR and checks the form. It uses a throwaway Chrome profile, so no real records are touched.

## Licence

This software is licensed under the PolyForm Noncommercial License 1.0.0 - see [LICENSE](LICENSE).

Commercial or business use of this software requires the prior written acknowledgement of Dawn Studio.
