# Step 4: Challenge, then ask for approval

Read your spec as someone who wants it to fail. Fix what you find. If you can start a second agent or a fresh chat, give it only the JSON and these questions.

1. What happens if the main action is done twice, or by two people at once?
2. What can a stranger do by changing an id, a price or a hidden field?
3. Which business rule has no requirement and no failure case?
4. What happens when each outside service is down?
5. Which screen state did you leave vague?
6. What personal data is stored that nothing uses?
7. Which "no" from the owner is contradicted by the idea or the data fields?
8. Could a builder satisfy every criterion and still miss the point?
9. What does the owner have to pay, sign up for, or do each week?

Then run the check (`node spec-designer/tools/spec.mjs check`) and fix every error. If you cannot run commands, tell the owner to ask a coding agent or developer to run it.

## Approval
Show one page: what version 1 does, what it will not do, the rules, the protections switched on, every "no" answer, cost, assumptions and the build plan. Ask the owner to read the "no" answers again.

Only the owner approves: run `node spec-designer/tools/spec.mjs approve --by "Name"` with the owner's name and permission. Then `render`.

Approval stores a SHA-256 fingerprint of each part of the spec (not progress). `check` uses it to show what changed after approval. It is not a signature and does not prove who approved: anyone with write access to the files can approve again. Review changes to `specs/spec.json` before building.

For `critical` products, say plainly: a qualified person should review money handling, sensitive data, safety behaviour or tenant separation before real use.
