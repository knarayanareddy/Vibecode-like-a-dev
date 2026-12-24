# Paws & Calendar (worked example)

Read in order: `specs/OWNER-SUMMARY.md`, `specs/product.md`, `specs/experience.md`, `specs/technical.md`, `specs/spec.json`.

Commands (from the project root once built):
- run: `npm run dev`
- test: `npx vitest run --reporter=default --reporter=junit --outputFile.junit=test-results.xml`
- check: `node tools/spec.mjs check specs/spec.json`
- proof: `node tools/spec.mjs prove specs/spec.json --report test-results.xml`

Rules: build one task at a time; test names carry `[CRITERION-ID]`; never weaken a test or edit a requirement to fit code; no live payment keys or real customer data before release.
Stop and ask when: a business rule is missing, a new paid service is needed, or the same fix fails three times.
