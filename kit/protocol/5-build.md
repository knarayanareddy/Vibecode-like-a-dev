# Step 5: Build

For each task, in order:

1. Read the task's requirements. Say what you will change.
2. Write a test for every criterion, with its ID in square brackets in the test name: `it('[PAY-2.1] records a repeated notification once', ...)`.
3. Run it and see it fail for the right reason.
4. Build the smallest thing that passes. Test through the real server or domain code, not a copy of it.
5. Run all tests and `node tools/spec.mjs prove specs/spec.json --report test-results.xml`. During the build, missing proof for later tasks is expected; a failure never is.
6. Show the owner the task's demo in plain language. Wait.

## Hard rules
- Never delete, skip or weaken a test to make it pass.
- Never edit a requirement to match the code. Propose a change and ask; approval is then repeated.
- No secrets in code, chat or logs. Use the settings file and provide an example with blank values.
- No real customer data and no live payment keys before release.
- No new paid service without saying what it costs.
- After three failed attempts at the same problem, stop and explain.

## Before release
All "must" criteria proven, the owner has walked through `acceptance.md`, a backup has been restored, a rollback has been tried, and someone receives error alerts. For `critical` level, a qualified person reviews the security of money, sensitive data and tenant separation. AI review is not a substitute.

## Test report
Vitest: `npx vitest run --reporter=default --reporter=junit --outputFile.junit=test-results.xml`
pytest: `pytest --junitxml=test-results.xml`
Node: `node --test --test-reporter=junit --test-reporter-destination=test-results.xml`
