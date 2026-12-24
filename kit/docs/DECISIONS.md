# Every decision, explained

Each entry gives the decision, the reason, what I rejected, and what it costs you.

## A. Strategy

### A1. Add a front door; do not rewrite the engine
**Decision.** Keep your compiler and runtime. Add v2 as a self-contained `kit/` folder, plus a small patch to the existing code.
**Why.** The engine passes its own suite and embodies real care: determinism, permanent IDs, honest skip lists. The failures are at intake, at authoring the product's behaviour, and in one CI template. A rewrite would discard working code to fix problems that live at the edges.
**Rejected.** A ground-up v2 compiler. It would take far longer and arrive with no track record.
**Cost.** The repo now has two paths. The README should send newcomers to `kit/` and engineers to the CLI. v2 does **not** have your drift detection, sandbox, polyglot stacks or regulatory overlays. For regulated work, use your overlays as well.

### A2. Let the model write the spec; let code check it
**Decision.** The LLM interviews and authors. A small script checks structure and the safety floor.
**Why.** Turning a salon into "no double booking, 15-minute hold, refund 48 hours ahead" takes language understanding. A template compiler can only insert nouns into sentences, which is how "written by an appointment" happened. Code is better at what a model is bad at: never forgetting, never softening.
**Rejected.** Pure templates (generic output). Pure prompting (nothing stops the model skipping security when the chat gets long).
**Cost.** Two runs will not be byte-identical. You trade reproducibility for relevance, and the approval fingerprint freezes the result once you accept it.

### A3. Make the Markdown protocol work without installing anything
**Decision.** Everything the model needs is readable text, and also bundled into `SPEC-DESIGNER.md`.
**Why.** Your target users work in chat and design tools. "Install Node 22 and run npx" loses them at step one.
**Rejected.** MCP or CLI as the primary path. Both are fine as extras.
**Cost.** Without Node the checks are done by the model reading its own work, which is weaker. The protocol orders it to say so.

## B. Safety

### B1. A missing keyword is never a "no"
**Decision.** Answers are yes, no or unsure. Only the owner can give "no". Unsure counts as yes. The scanner can only say "likely" or "ask".
**Why.** This is the direct fix for the worst finding. Keyword lists are always incomplete, so the design must be safe when they miss.
**Rejected.** Adding more keywords only. I did that for the upstream patch, and the candle shop still slipped past the personal-data cue.
**Cost.** Unsure users get a longer spec than they may need. Over-specifying a to-do list wastes time; under-specifying payments loses money.

### B2. Safety requirements are fixed text in one file
**Decision.** `packs.json` holds each safety requirement. The checker fails if one is missing or reworded. App detail goes in `inThisApp`.
**Why.** Models under pressure to finish will "simplify" a rule. Exact matching is crude but cannot be argued with.
**Rejected.** Letting the model paraphrase and judging meaning with another model: not repeatable, and the judge can be wrong in the same way.
**Cost.** Wording is sometimes stiff. A rule that does not fit needs an explicit owner waiver.

### B3. Ten plain questions instead of a tier formula
**Decision.** Ten flags, each a plain-language question, and three levels: essential, careful, critical.
**Why.** An owner can answer "will people pay?" but cannot audit a weighted score.
**Rejected.** Four tiers with weights and stage caps. Stage caps can lower rigor exactly when a beginner calls a real product a "prototype".
**Cost.** Coarser. There is no scale or stage signal; the design step handles those.

### B4. There is always a baseline
**Decision.** Every product gets: runs from a fresh copy, handles bad input and outages, usable by keyboard on a phone.
**Why.** A "sketch" that real people use still loses their input when the network drops.
**Cost.** A throwaway experiment carries three extra requirements. The owner can waive them.

### B5. Waivers are allowed, visible and owner-only
**Why.** A rule nobody can override gets the whole system abandoned. A silent override is worse. Each waiver prints on every check.

## C. Spec shape

### C1. Seven files, split by reader
**Decision.** Owner summary, product, experience, technical, acceptance, machine contract, agent instructions.
**Why.** The owner reads one page. A design agent needs only `experience.md`. A coding agent starts at `AGENTS.md`.
**Rejected.** One large file (crowds the context window) and nine-plus files (nobody reads them; they drift apart).
**Cost.** `technical.md` is dense for a large system. Split it when it passes about 300 lines.

### C2. Given / when / then, with a required failure case
**Why.** A named start, action and observable result can become a test without interpretation. Requiring a failure case forces the question beginners never think to ask.
**Rejected.** User stories alone: they state wishes, not checks.
**Cost.** Requiring at least one failure case does not mean the important ones were found. The challenge step exists for that.

### C3. Design is a first-class output
**Decision.** Every screen lists its main action and loading, empty, error and success states, plus tokens and tone.
**Why.** Generated apps usually fail in the states nobody described. Design agents need exactly this and engineering specs rarely supply it.
**Cost.** More up-front work. It does not replace looking at the result.

### C4. Sixteen disciplines, none may be silent
**Why.** Omission is the failure you cannot see. "Not needed because..." makes the choice reviewable.
**Cost.** A few lines of obvious statements on small projects.

### C5. Boring default stack, and the owner's tool wins
**Why.** Managed sign-in, database and payments remove whole classes of mistakes. Fighting your design tool's native stack creates more bugs than a slightly better framework prevents.
**Cost.** Some lock-in and monthly fees. The spec must name them.

### C6. Thin vertical slices with a demo each
**Why.** An owner cannot review a database layer, but can tap a button. The first slice is deployed, so hosting problems surface on day one.

### C7. A click-through acceptance list
**Why.** It is the one test a non-technical owner can run and trust, and it catches "tests pass, app is wrong".

## D. Verification

### D1. Proof is an executed, passing test tagged with the criterion ID
**Decision.** `[PAY-2.1]` in the test name, read from a Vitest/Jest JSON or JUnit XML report.
**Why.** Comments and code shape can be faked, and parsing ten languages is complex. A runner report is language-neutral and only lists what ran. Skipped is not proof.
**Rejected.** Source-code heuristics (your spec-check does this well, but it was still fooled by 1 + 1).
**Cost.** A test can carry the tag and assert nothing useful, and a model could write a fake report. CI should generate the report itself, and someone should review tests for critical areas. **This is a floor, not a guarantee.**

### D2. Per criterion, not per requirement
**Why.** One happy-path test must not cover the double-charge case.
**Cost.** More tests. That is the point for money and data.

### D3. Approval fingerprint
**Why.** The easiest way for an agent to pass is to edit the requirement. Any change to flags, requirements or waivers after approval fails the check.
**Cost.** An agent with file access could re-run approve. It is a tripwire, not a lock: review changes to `spec.json` in Git.

### D4. Zero dependencies, one small engine
**Why.** Nothing to install or audit, and the website and command line share the same code, so their answers cannot diverge.
**Cost.** The JUnit reader is a focused parser, not a full XML library.

### D5. A second reviewer and a human for critical work
**Why.** The author of a spec shares its blind spots. No check here can judge whether payment code is secure.

## E. Upstream patch

### E1. Add cues and an explicit warning
**Why.** Smallest change that stops the salon becoming tier 0. I left the offline data model unchanged because making every unmatched flag require confirmation changes behaviour many users and tests rely on. That is your call as maintainer; I recommend it.

### E2. Run the project's real test runner in CI
**Why.** An execution gate that cannot run is either red forever or gets deleted.
**Cost.** Detection covers Vitest, Jest and Node. Python, Go and others still need their own line. Non-SHA-pinned actions in the kit's template should be pinned before production.

### E3. Reject arithmetic on literals; drop import resolution
**Why.** I first also rejected imports that point nowhere. Four of your tests failed, because your static fixtures intentionally import absent modules. Executed proof already catches that case, so I removed my change and left your tests as they were.

## F. This website

### F1. Intake runs entirely in your browser
**Why.** Your idea is not sent anywhere, and no API key is needed. The site prepares the prompt; your chosen AI does the writing.
**Cost.** The site cannot generate the spec by itself.

### F2. Files are shown from the same source you download
**Why.** What you read here is exactly what lands in your project.

## What is not proven
- The protocol has **not** been run against live models here. Test it with two or three real ideas and models before advertising it.
- The checker is tested; the quality of a model's product requirements is not measured.
- Nothing here is legal advice or a security audit.

## Suggested next steps
1. Run five real ideas through three models; keep the failures as regression cases.
2. Make offline intake ask about every undetected risk.
3. Feed `kit/specs/spec.json` into your compiler's drift and overlay features.
4. Watch one non-technical person use it without helping them.
