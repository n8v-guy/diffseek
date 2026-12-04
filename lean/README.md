# Lean release candidate

The store release still uses the original extension. To exercise the rewrite
with the same version, permissions, icons, and Firefox identity:

```sh
pnpm build
node lean/package.mjs chrome
node lean/test/browser.mjs
pnpm exec wxt zip -b firefox --config config/wxt.config.ts
node lean/package.mjs firefox
node scripts/firefox-package-smoke.ts --lean
node --test lean/test/*.test.mjs
```

The lean directories and Firefox archive are written under `.output/`. The
Chrome and Firefox package checks exercise the rewrite, not the original
bundle. The signed-in Chrome smoke uses the existing test PR and does not
change its Viewed state. Store promotion requires parity and live checks on
this artifact; no store workflow selects it yet.
