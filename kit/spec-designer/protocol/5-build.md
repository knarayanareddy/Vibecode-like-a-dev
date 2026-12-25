# Step 5: Build

Start only if `approval` is set and `check` passes. For each task, in order:

1. Set its `status` to `building`. Say what you will change.
2. Write one test per criterion, with **exactly one** id in the test name: `it('[PAY-2.1] records a repeated notification once', ...)`. Where brackets are not allowed: `test_ac_PAY_2_1_...`.
3. Run it and see it fail for the right reason.
4. Build the smallest thing that passes. Test through the real server or domain code, not a copy of it.
5. Set `status` to `done` and run `node spec-designer/tools/spec.mjs ci`. It requires proof for finished tasks only.
6. Show the owner the task's demo in plain language. Wait.

## Hard rules
- Never delete, skip or weaken a test to make it pass.
- Never edit a requirement to match the code. Use step 6.
- Never write the test report by hand.
- No secrets in code, chat or logs. Provide an example settings file with blank values.
- No real customer data and no live payment keys before release.
- No new paid service without saying what it costs.
- After three failed attempts at the same problem, stop and explain.

## Criteria only a person can check
Ask the owner to do it, then record exactly what they report:
`{ "id": "BASE-3.1", "by": "Name", "date": "2026-01-31", "result": "pass", "note": "" }`

## Before release
- `node spec-designer/tools/spec.mjs ci --release` passes.
- The owner has walked through `specs/acceptance.md`.
- A backup has been restored, a rollback has been tried, and someone receives error alerts.
- For `critical`: a qualified person has reviewed the risky parts. AI review is not a substitute.
