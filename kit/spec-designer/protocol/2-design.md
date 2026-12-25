# Step 2: Design

Work through **every** entry under `disciplines` in `packs.json`. For each, write:

- `decision`: what you chose, specific enough that two builders would do the same thing
- `why`: one or two sentences tied to this owner's answers
- `rejected`: the realistic alternative and why not

If one truly does not apply, write `{ "notNeeded": "reason" }`. You cannot do that for a discipline marked `always`, for design disciplines when there is a screen, or when its risk flag is on.

## Good and bad decisions

| Weak | Strong |
| --- | --- |
| "Use a database." | "Managed Postgres. A unique constraint on (groomer, start time) prevents double booking." |
| "Make it secure." | "Every record query filters by the signed-in staff id on the server; customers reach a booking only by an expiring secret link." |
| "It should be fast." | "Booking page usable within 2.5 seconds on a mid-range phone over 4G." |

## Also decide
- **Screens** (if any): every screen, its one main action, and its loading, empty, error and success states.
- **Tokens:** four hex colours (`background`, `text`, `accent`, `onAccent`) and two fonts. Text pairs need 4.5:1 contrast.
- **Data:** every stored field, whether it is `none`, `personal` or `sensitive`, why it is kept and how long.
- **Actions:** everything a person or system can do, who may do it, and what it refuses.

## Choosing a stack
Use what the owner's tool already builds with unless a requirement rules it out. Otherwise: TypeScript, one full-stack web framework, managed Postgres with sign-in, a hosted payment provider, a managed email/SMS provider. State the cost. Check current prices and documentation if you can browse; if not, say "to confirm".
