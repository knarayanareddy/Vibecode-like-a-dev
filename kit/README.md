# Spec Designer

Give an AI your idea. It interviews you, works through the engineering and design disciplines, and writes a specification you approve **before anything is built**.

## Pick one way

**A. Chat or design tool (nothing to install)**
Attach `spec-designer/SPEC-DESIGNER.md` and write: *"Follow this. My idea is: ..."*
When it gives you `spec.json`, keep it. Way B or C below can check it, get the owner's approval, and render the readable documents. If you can use neither, ask the AI to show a plain-language summary in the chat.

**B. Coding agent (Claude Code, Codex, Cursor, Copilot and similar)**
Copy everything in this folder, including hidden folders, into an empty project (or your existing one; keep your own `AGENTS.md` and add one line pointing to `spec-designer/START-HERE.md`). Then write: *"My idea is: ..."*

**C. Checks on every change (before real users)**
As B, with the project on GitHub. `.github/workflows/spec.yml` runs automatically. To run it yourself you need Node 18 or newer:

```bash
node spec-designer/tools/spec.mjs check
node spec-designer/tools/spec.mjs approve --by "Your Name"
node spec-designer/tools/spec.mjs render
node spec-designer/tools/spec.mjs ci              # finished tasks must have proof
node spec-designer/tools/spec.mjs ci --release    # every "must" criterion must have proof
```

Tagging a version (`v1.0.0`) runs the release check.

## What you get
| File | For |
| --- | --- |
| `specs/spec.json` | The one contract. Everything else is generated from it |
| `specs/OWNER-SUMMARY.md` | You: one page, no jargon |
| `specs/experience.md` | A design tool: screens, states, colours, tone |
| `specs/product.md`, `specs/technical.md` | A coding agent |
| `specs/acceptance.md` | You: try it before release |

## What the checks prove, and what they do not
- `check`: the plan is complete and consistent with your answers. It cannot tell whether your answers are true or your decisions are wise.
- `ci`: a test named after each criterion ran and passed. It cannot tell whether that test is a good test.
- Approval: stores SHA-256 fingerprints and flags edits made after you approved. It is not a signature and does not prove who approved; someone with file access can approve again, so review changes to `spec.json`.
- None of this replaces trying the product, or a qualified reviewer for money, sensitive data or safety.

## Upgrading from the version 2 kit
Ask your agent: *"Convert my old `specs/spec.json` to version 3 following `spec-designer/protocol/3-write.md`, keeping every requirement id."* Then check and approve again.

## Test the kit itself
```bash
node --test spec-designer/tools/selftest.mjs
```
