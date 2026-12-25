# Step 3: Write the spec

Create these files. Keep each short enough to be read in full. If you cannot create files, print each one under a heading with its path.

```
AGENTS.md                 how to work here (read first by coding agents)
specs/OWNER-SUMMARY.md    one page, no jargon: what we build, what we do not, costs, risks, open questions
specs/product.md          users, journey, scope, non-goals, success number, business rules
specs/experience.md       screens with all states, design tokens, tone; paste-ready for a design agent
specs/technical.md        domain, data, architecture, interfaces, security, privacy, reliability, delivery, operations
specs/acceptance.md       a click-by-click checklist the owner can follow to accept the product
specs/spec.json           the machine-readable contract (below)
```

## spec.json

```json
{
  "version": 2,
  "project": { "name": "", "idea": "", "owner": "", "level": "essential | careful | critical" },
  "flags": { "money": { "answer": "yes", "answeredBy": "owner", "note": "" } },
  "requirements": [{
    "id": "REQ-1", "source": "product", "priority": "must", "title": "", "statement": "The system shall ...",
    "acceptance": [
      { "id": "REQ-1.1", "kind": "success", "given": "", "when": "", "then": "" },
      { "id": "REQ-1.2", "kind": "failure", "given": "", "when": "", "then": "" }
    ]
  }],
  "tasks": [{ "id": "T1", "title": "", "requirements": ["REQ-1"], "demo": "what the owner will see" }],
  "openQuestions": [{ "question": "", "blocking": false, "default": "", "answer": "" }],
  "waivers": [],
  "approval": null
}
```

- All ten flags must be present. `level` is `critical` if money, sensitiveData or multiOrg is not "no"; otherwise `careful` if any flag is not "no"; otherwise `essential`.
- Include `BASE-*` plus the pack of every flag that is not "no", with `"source": "pack"`, `"priority": "must"`, criteria copied **exactly**, and `inThisApp` naming the real screens and records.
- Product requirements (`REQ-n`) cover every feature and every business rule. Each needs at least one failure case.
- A criterion is testable: a named input and an observable result. Ban "fast", "easy", "secure", "intuitive" without a number or a check.
- A criterion only a person can judge gets `"manual": true`.
- Tasks are thin vertical slices, each ending in something the owner can see. The first is a walking skeleton that is already deployed. Every "must" appears in a task.
- Never set `approval`. That is the owner's action.

## AGENTS.md must contain
The read order, the exact run/test/check commands, the rules from `protocol/5-build.md`, and when to stop and ask.
