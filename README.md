# OneSpends

**[繁體中文](README.md) | [English](README.en.md)**

所有支出集於一處，一眼看清。

Local-first：收據 OCR → dashboard。線上版：https://onespends.dawnstudio.app

## 結構

- Site root = 靜態 PWA，與部署版本完全一致（無 framework、無 build step）：landing `index.html`、app `app.html`，OCR、parser 及 sync client 在 `js/`，離線 OCR 引擎（Tesseract + PP-OCRv5）收於 `vendor/`，測試在 `tests/`。
- `worker/` = 雲端同步 backend（Cloudflare Worker + D1）：以 `@dawn-studio/auth` 作 magic-link 登入，schema 在 `worker/schema.sql`，以 `worker/tools/deploy-worker.py` 部署。詳見 `worker/ARCHITECTURE.md`。

## 部署

網站用 Cloudflare Pages direct upload，backend 用 Worker deploy script。Push 此 repo **不會**自動部署線上網站。

## 授權

本軟件以 PolyForm Noncommercial License 1.0.0 授權，見 [LICENSE](LICENSE)。

商業或業務用途須事先取得 Dawn Studio 書面確認。
