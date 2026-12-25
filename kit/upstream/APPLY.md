# Adding this to your repository

`fixes.patch` was made against commit `64ff9cf`. With it applied, `npm run check` exited 0 on Node 22.24.

```bash
cd Vibecode-like-a-dev
git checkout -b v2
git apply path/to/kit/upstream/fixes.patch
cp -r path/to/kit ./kit
npm run check
node --test kit/tools/selftest.mjs
```

The patch changes:
- `factory/risk-hints.json`: plain-language cues
- `factory/cli.mjs`: CI installs dependencies and uses Vitest, Jest or Node; intake lists undetected risks
- `factory/templates/spec-check.mjs`: `1 + 1` style assertions count as unable to fail; removes a false "no passing test" notice
- `factory/test/plain-language-and-ci.test.mjs`: new tests
- regenerated copies of `spec-check.mjs` and `sbom.cdx.json`

Verified on a fresh clone with both the patch applied and `kit/` copied in: `npm run check` exited 0 and the kit self-test passed (19 of 19).

Suggested line near the top of your README:

> **New here, or not a developer?** Start in [`kit/`](kit/README.md).
