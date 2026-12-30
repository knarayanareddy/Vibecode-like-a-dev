# Spec Designer checker website

This is the browser checker for the v3 kit. It uses the same `kit/spec-designer/tools/engine.mjs` as the command line, and it reads the kit files from `kit/` at build time, so the browser and CI checks cannot drift apart.

People can write an idea, copy one message for an AI chat, paste the returned `spec.json`, check it, approve it, read the generated documents, and download a starter project. Everything runs in the browser. The page sends nothing to a server.

## Run locally

```bash
npm --prefix site ci
npm --prefix site run dev
```

Open the local URL that Vite prints.

## Typecheck, build and test

```bash
npm --prefix site run typecheck
npm --prefix site run build
npm --prefix site test
```

The build writes one self-contained file to `site/dist/index.html`. You can open that file directly or serve it from any static host. The test checks that the built file embeds every file in `kit/` and loads nothing from the network.

The built page also carries a strict Content-Security-Policy meta tag. `script-src` and `style-src` hold SHA-256 hashes of the inlined blocks only, and `connect-src` is `'none'`, so the page cannot load code or data from the network. A meta policy cannot set `frame-ancestors`; add that header at the host if you need clickjacking protection.

## Hosting

No hosted page is enabled for this repository yet. To publish the checker, serve the built `site/dist/index.html` from a static host such as GitHub Pages, and add the live URL to the repository README and `kit/README.md` only after it is deployed.
