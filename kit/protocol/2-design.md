# Step 2: Design

Work through every discipline. For each one, make a decision, write why in one sentence, and name the option you rejected. If a discipline truly does not apply, write "Not needed because ...". Silence is not allowed.

| # | Discipline | You must decide | Principle to apply |
| --- | --- | --- | --- |
| 1 | Product | Users, the single main journey, version 1 scope, at least 3 non-goals, one success number | Smallest thing that solves the real problem |
| 2 | Experience | Every screen; for each: purpose, main action, and loading, empty, error and success states | One primary action per screen; prevent errors before explaining them |
| 3 | Visual design | Colour, type, spacing and corner tokens; tone of voice; phone layout first | Consistency through tokens; text contrast at least 4.5:1 |
| 4 | Accessibility | Keyboard, labels, focus, target size, motion preferences | WCAG 2.2 AA |
| 5 | Domain | The nouns (one name each), the rules that must always hold, and the life stages of each important record | Put rules in one place, apart from screens and databases |
| 6 | Data | Records, fields, which are personal or sensitive, how long kept | Do not collect what you do not use |
| 7 | Architecture | Stack and hosting; the parts and how they talk | Boring and managed over clever; one deployable app until evidence says otherwise |
| 8 | Interfaces | Each action the app exposes, who may call it, what it refuses, one error shape | The server never trusts the browser |
| 9 | Security | What could an attacker or careless user do to each action? Where do secrets live? | Deny by default; buy sign-in and payments, do not build them |
| 10 | Privacy and law | Notices, consent, retention, deletion; which laws to check | You are not a lawyer: name what to confirm and with whom |
| 11 | Reliability | What happens when each outside service is slow or down; retries; time zones; two people acting at once | Anything that can happen twice will |
| 12 | Testing | One test per acceptance criterion; which few need a person | Failure cases matter as much as success |
| 13 | Delivery | Environments, how to release, how to undo a release | Every release can be rolled back |
| 14 | Operations | Who gets told when it breaks, backups, restore drill | If nobody is told, it is not monitored |
| 15 | Cost and ownership | Monthly estimate at launch and at 10x; which accounts the owner must hold | The owner owns the domain, data and billing accounts |
| 16 | AI use (if any) | What the model may see and do, fallback, spending cap | Model output is untrusted input |

## Choosing a stack
Use what the owner's tool already builds with, unless a requirement rules it out. Otherwise: TypeScript, one full-stack web framework, a managed Postgres with sign-in included, a hosted payment provider, a managed email/SMS provider. Say what it costs and what would make you change your mind. Check current prices and documentation if you can browse; otherwise mark them "to confirm".
