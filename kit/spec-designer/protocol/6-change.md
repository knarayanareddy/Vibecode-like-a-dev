# Step 6: Change something after approval

1. Restate the change in plain language. Say what it touches: requirements, data, screens, cost, risk.
2. Ask the risk questions again for anything new. A new feature can turn a "no" into a "yes".
3. Edit `spec.json`. Never reuse or renumber an id. To drop something, set its priority to `later` and remove it from tasks.
4. Add a new task for the new work. If a finished requirement changed, set its task back to `todo`.
5. Run `check`. It will list everything that differs from what was approved. Show the owner that list in plain words.
6. The owner approves again. Then `render` and build.

A bug is different: the spec is right and the code is wrong. Write a failing test tagged with the criterion, then fix the code. If no criterion covers the bug, that is a change: add one.
