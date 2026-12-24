# End-to-end review of Vibecode-like-a-dev

Reviewed at commit `64ff9cf` (package version 0.21.0), on Node 22.24.

## Verdict

The engine is serious work. The front door for a non-technical person does not yet deliver what is advertised, and it fails **quietly**: it produces a confident, tidy packet that is missing the protections the product needs.

**Baseline:** 605 main tests passed, 0 failed, 1 skipped; 4 extension tests passed. (Under Node 20 the suite fails, as expected: Node 22 is required.)

**Scope of this review:** the README journey (`init`, `intake`, `plan`, `compile`, `spec-check`, `gates`, `ci init`), the bootstrap prompt, the risk scanner, the policy and catalog, and the upstream test suite. I did not audit the sandbox, studio, stores, missions or runtime delivery code line by line, and I ran no live model.

## What is genuinely good (keep it)

- Deterministic compiler: same profile in, same bytes out.
- Acceptance criteria with failure paths, and test anchors that link them to code.
- Nothing is dropped silently: deferred and skipped practices are listed.
- Zero runtime dependencies and a large, fast test suite.
- Honest labels such as `static-asserted` versus executed, and a stated benchmark caveat.

## Findings

### 1. Critical: ordinary language hides the biggest risks

Input: *"I run a dog grooming salon. I want customers to book appointments online and pay a deposit, get text reminders..."*

Offline intake recorded `payments`, `pii`, `publicFacing` and `integrations` all as **false, confidence 0.8**. After `--accept-suggested` the packet was **tier 0 "sketch"**: 6 requirements, 3 gates, no security, authorization or payment correctness at all.

A tool where parents log **children's allergies** also got no risk flags. **Root cause:** keyword cues expect developer wording ("accepts payments", "SMS reminders"), and no match is stored as `false`.

### 2. Critical: the generated CI cannot pass for the default stack

`vld ci init` runs `node --test` whenever `package.json` mentions `"test"`. The recommended stack is TypeScript with Vitest. I reproduced it: `npm test` passed, and the generated CI command failed with *"Vitest failed to find the current suite"*. The workflow also never installs dependencies.

### 3. High: hollow tests satisfy the "done" gate

With requirements marked done, four tests containing only `assert.strictEqual(1 + 1, 2)`, importing a file that did not exist, produced `PASS · 4 of 4 automated requirement(s) proven [static-asserted]`. The output does say it was a static check, but a non-technical owner will read "PASS".

### 4. High: there is no interview

A person who does not know what "data-pipeline", "mvp" or "multiTenant" mean has to choose or confirm them. The offline wizard with every default accepted saves the placeholder idea *"One paragraph: who it is for..."*, and it compiles.

### 5. High: the spec does not describe the product

The salon packet contains no booking, deposit, double-booking, cancellation or opening-hours behaviour. It has generic requirements plus one that says the product's rules should be written down.

### 6. Medium: word substitution produces nonsense

Verbatim from the salon packet: *"Importing deposit data from an existing system: v1 starts empty and the first appointment enters it by hand."* and *"Every word in v1 is written by an appointment."* The extractor chose "deposit" as the main thing and "appointment" as a person.

### 7. Medium: design is barely covered

There are accessibility, tokens and UI-state practices, but no screens, flows, visual direction or content: what a design agent needs.

### 8. Medium: the chat path is heavy and inconsistent

`prompts/bootstrap.md` asks a chat tool to read several repository files it may not be able to open, to pick kind and stage itself, and to write nine documents regardless of size, while the CLI writes one for tier 0.

### 9. Low: the README speaks to engineers

It leads with hash chains, confinement backends and EARS. A newcomer cannot tell which three commands matter.

### 10. Low: a false warning on every Vitest or Jest run

The checker printed *"test-report.json contains no passing test"* directly above *"4 of 4 executed-passed"*. The verdict was right; the notice only counted results without a file name. A broken test did still fail the run.

## Status of each finding

| # | Fixed in upstream patch | Addressed in v2 kit |
| --- | --- | --- |
| 1 | Partly: new plain-language cues and a "not detected is not absent" notice | Yes: only the owner can say "no" |
| 2 | Yes | Yes: one explicit runner line, JUnit output |
| 3 | Partly: literal arithmetic now rejected | Partly: needs executed, ID-tagged tests; test quality still needs review |
| 4 | No | Yes: plain-language interview |
| 5 | No | Yes: the model writes real product requirements, and the checker requires them |
| 6 | No | Yes: no noun substitution |
| 7 | No | Yes: screen-by-screen design file |
| 8 | No | Yes: one-file bundle |
| 9 | No | Yes: short README with three paths |
| 10 | Yes | Not applicable |
