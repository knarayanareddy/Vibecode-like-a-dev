# Step 4: Challenge your own spec, then get approval

If you can, use a fresh session or a second model for this: the author is a poor reviewer.

Attack the spec as each of these and **fix** what you find:

- **A confused first-time user** on an old phone: where do they get stuck?
- **A cheat:** how do I get something free, see someone else's data, or act as the owner?
- **Bad luck:** double tap, two people booking the same slot, a payment that succeeds after the page closed, daylight saving, the provider being down for a day.
- **The builder:** which sentence could mean two different things?
- **The owner in six months:** how do I change a price, remove a person, move providers, find out why something happened?
- **The accountant and the regulator:** what must be kept, what must be deleted, what needs a professional's answer?

Then run `node tools/spec.mjs check specs/spec.json`. If you cannot run it, go through the rules in step 3 one by one and say plainly that the check was done by reading, not by running.

## Ask for approval
Show `OWNER-SUMMARY.md`: what will be built, what will not, the riskiest points, monthly cost, open questions with your proposed defaults, and any professional advice needed. Ask them to say "approved" or what to change.

The owner approves with `node tools/spec.mjs approve specs/spec.json --by "Name"`. Without Node, record the date and their words in `OWNER-SUMMARY.md`.
