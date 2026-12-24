# Vibecode like a dev, v2: the spec designer kit

Give an AI your idea. It interviews you, covers the engineering and design disciplines, and writes a specification you approve before anything is built.

## Use it (pick one)

**A. Chat or design tool (no installs).** Attach or paste `SPEC-DESIGNER.md`, then write: *"Follow this. My idea is: ..."*

**B. Coding agent (Claude Code, Codex, Cursor, Copilot).** Copy the *contents* of this folder into a new, empty project folder and write: *"Read START-HERE.md and follow it. My idea is: ..."*

**C. With checks (recommended before real users).** As B, plus Node 20+:

```bash
node tools/spec.mjs check   specs/spec.json
node tools/spec.mjs approve specs/spec.json --by "Your Name"
node tools/spec.mjs prove   specs/spec.json --report test-results.xml
```

Copy `ci/spec.yml` to `.github/workflows/spec.yml` to run this on every change.

## What the checks prove, and what they do not
- `check`: the plan is complete and consistent with your risk answers. It cannot tell whether your answers are true.
- `prove`: a test tagged with each criterion ran and passed. It cannot tell whether that test is a good test.
- Neither replaces you trying the product (`acceptance.md`) or, for money and sensitive data, a qualified reviewer.

## Test the kit itself
```bash
node --test tools/selftest.mjs
```
