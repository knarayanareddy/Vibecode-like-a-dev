# Step 3: Write `specs/spec.json`

If you can run commands, start with `node spec-designer/tools/spec.mjs new --surfaces web` and fill in every `__FILL__`. Otherwise write this shape:

```json
{
  "version": 3,
  "project": { "name": "", "idea": "", "owner": "", "surfaces": ["web"], "level": "essential | careful | critical" },
  "flags": { "money": { "answer": "yes", "answeredBy": "owner", "ownerWords": "Yes, a deposit" } },
  "product": { "users": "", "problem": "", "journey": ["", ""], "nonGoals": ["", "", ""], "successMeasure": "", "rules": [""] },
  "design": {
    "tone": "",
    "colors": { "background": "#ffffff", "text": "#1a1a1a", "accent": "#1d4ed8", "onAccent": "#ffffff" },
    "fonts": { "heading": "", "body": "" },
    "screens": [{ "name": "", "purpose": "", "primaryAction": "", "loading": "", "empty": "", "error": "", "success": "" }]
  },
  "data": { "records": [{ "name": "Booking", "fields": [{ "name": "phone", "sensitivity": "personal", "purpose": "", "keep": "" }] }] },
  "actions": [{ "name": "", "who": "", "refuses": "" }],
  "disciplines": { "product": { "decision": "", "why": "", "rejected": "" } },
  "requirements": [{
    "id": "REQ-1", "source": "product", "priority": "must", "title": "", "statement": "The system shall ...",
    "acceptance": [
      { "id": "REQ-1.1", "kind": "success", "given": "", "when": "", "then": "" },
      { "id": "REQ-1.2", "kind": "failure", "given": "", "when": "", "then": "" }
    ]
  }],
  "tasks": [{ "id": "T1", "title": "", "demo": "what the owner will see", "requirements": ["REQ-1"], "status": "todo" }],
  "commands": { "install": "npm ci", "test": "npx vitest run --reporter=junit --outputFile.junit=test-results.xml", "report": "test-results.xml" },
  "openQuestions": [{ "question": "", "default": "", "blocking": false, "answer": "" }],
  "waivers": [],
  "manualChecks": [],
  "approval": null
}
```

## Rules
- **Level:** `critical` if any active flag is critical in `packs.json`; else `careful` if any flag is active; else `essential`.
- **Product requirements** (`source: "product"`, ids `REQ-n`) describe what *this* app does, using the owner's words and rules. Cover each journey step and each business rule. Each needs a success and a failure criterion.
- **Safety requirements** (`source: "pack"`): copy every baseline one that fits the surfaces (`all` always; `ui` when there is a screen; `headless` when there is an API, command-line or scheduled surface) and every one for each flag that is not "no". Copy id, title, statement and acceptance exactly, then add `inThisApp`.
- Use `"verify": "manual"` only when software cannot check it.
- **Tasks** are thin end-to-end slices, at most 5 requirements each, first one deployable. Every "must" is in a task.
- **Commands** must write a JUnit XML or Vitest/Jest JSON report to `report`.
  - Vitest: as above
  - pytest: `pytest --junitxml=test-results.xml` (name tests `test_ac_REQ_1_1_...`)
  - Node: `node --test --test-reporter=junit --test-reporter-destination=test-results.xml`
- **Command rules:** `install` and `test` run as a program plus arguments, with no shell.
  - Quotes group an argument that has spaces; backslash is an ordinary character.
  - Shell operators, pipes, redirection, substitutions, line breaks and `NAME=value` prefixes are rejected, even inside quotes.
  - A blank `install` is skipped.
  - On Windows, `npm` and `npx` work; other `.cmd`/`.bat` programs are refused, so use a Node entry point instead.
- Leave `approval` as `null`.

## If your answer is long
Never shorten safety requirements or drop disciplines to fit. Send the JSON in two parts and say so.
