export interface Decision {
  title: string;
  decision: string;
  why: string;
  rejected: string;
  cost: string;
}
export interface Group {
  id: string;
  title: string;
  intro: string;
  items: Decision[];
}

export const groups: Group[] = [
  {
    id: "strategy",
    title: "Strategy",
    intro: "What to change, what to leave alone, and who this is for.",
    items: [
      { title: "Rebuild the front door, keep the engine", decision: "Version 3 replaces the kit/ folder. The compiler and runtime in factory/ get only a two-line cue patch and a test.", why: "The engine passes its suite and serves engineers. The broken promises are on the path a non-developer takes: a missing file, red CI, gaps in the checker. All of those live in kit/.", rejected: "Rewriting the engine. It is a large codebase with 600 tests, and I did not audit its sandbox, studio or runtime code line by line. Rewriting what I have not reviewed would trade known behaviour for unknown.", cost: "The repository still has two ways to make a spec. The kit has no drift scanning, sandbox or regulatory overlays. For regulated products, use the engine's overlays as well." },
      { title: "Design for someone who cannot install anything", decision: "The main path is: copy one message, paste it into any AI, paste the result back into a web page. A terminal is optional.", why: "Your goal names people with less technical knowhow who bring their own design agent or model. Every required install loses some of them.", rejected: "A hosted service that calls a model for them. It needs keys, billing, a server and custody of their ideas, and it locks them to one model.", cost: "Copy and paste is manual, and long specs can hit a chat tool's limits. The method asks the model to split the JSON, never to shorten safety rules." },
      { title: "The model thinks, code checks, the owner decides", decision: "Three roles with no overlap. The model interviews and designs. A small script checks completeness and consistency. Only the owner approves or waives.", why: "Turning “a salon” into “a 10 pound deposit, refundable up to 48 hours” needs language understanding. Not forgetting and not softening a rule needs code. Deciding what the business wants needs the owner.", rejected: "Pure templates, which give generic text. Pure prompting, where nothing stops a long chat from dropping security.", cost: "Two runs will not produce identical specs. Approval freezes whichever one you accept." },
      { title: "Stay model and tool neutral", decision: "Plain Markdown and JSON. AGENTS.md for coding agents, a one-line CLAUDE.md pointer, and a design brief any design tool can read.", why: "You asked that people be able to use their tool of choice. Formats that need a plugin or a specific protocol would break that.", rejected: "An MCP server as the primary route. The engine already offers one for those who want it.", cost: "No deep integration: the agent follows instructions, nothing forces it to. CI is where the forcing happens." },
    ],
  },
  {
    id: "contract",
    title: "The contract",
    intro: "What the model produces and why it has this shape.",
    items: [
      { title: "One file, everything else rendered", decision: "The model writes spec.json. The owner summary, product, design brief, technical design, acceptance checklist and agent instructions are generated from it.", why: "Copies drift. When a model writes six documents and a contract, they disagree, and an agent follows whichever it read last. Rendering also means less output for the model, so fewer truncated answers.", rejected: "Hand-written documents checked for consistency. Comparing free text reliably needs another model, which is not repeatable.", cost: "The documents read more like forms than essays. Editing them does nothing; you change the JSON." },
      { title: "JSON, not YAML or Markdown, for the contract", decision: "The contract is JSON with a version number.", why: "It parses with no dependencies in Node and in the browser, models produce it reliably, and a parse error is unambiguous.", rejected: "Markdown with headings (fragile to parse) and YAML (needs a library, and indentation errors are common in chat output).", cost: "JSON is unpleasant to read. That is why nobody is asked to: the rendered documents and the website do the reading." },
      { title: "Disciplines are fields, not advice", decision: "Twenty disciplines, each needing a decision, a reason and a rejected alternative, or a reason it is not needed. Some cannot be skipped: security always; design ones when there is a screen; privacy and AI when their risk is on.", why: "“All principles accounted for” is only true if something fails when one is missing. An omission is the error you cannot see.", rejected: "A checklist in the prompt, which version 2 had and the checker never read. A score or grade, which invites gaming.", cost: "A tiny project writes a few obvious lines. And the checker proves a decision exists, not that it is good. That is stated wherever results are shown." },
      { title: "Performance, content, measurement and localisation added", decision: "The list grew from sixteen to twenty.", why: "These are common sources of rework: slow pages on phones, vague error text, no way to know whether the product worked, and time zone or currency mistakes.", rejected: "Adding every discipline a large organisation has. Each one costs attention from a model with a limited context.", cost: "Longer specs." },
      { title: "Screens with every state, and measurable colour", decision: "With a screen, each one needs a purpose, one primary action, and loading, empty, error and success states. Four colour tokens are required and text contrast is computed.", why: "Generated interfaces usually fail in states nobody described. Contrast is one design rule that can be verified exactly, so it is.", rejected: "Leaving design to the design tool. It will invent the states, differently each time.", cost: "Only two colour pairs are checked. Everything else about visual quality needs your eyes." },
      { title: "Data fields are declared and cross-checked", decision: "Every stored field states its sensitivity, purpose and retention. A personal or sensitive field while you answered “no” is an error. Field names that look personal but are marked otherwise raise a note.", why: "People answer “no sensitive data” and then list allergy notes. The data model is where the contradiction shows.", rejected: "Trusting the answers alone.", cost: "Name matching is English and approximate, so it only warns. The hard error depends on the model labelling fields honestly." },
    ],
  },
  {
    id: "safety",
    title: "Risk and safety",
    intro: "How protections are switched on, and why they are hard to lose.",
    items: [
      { title: "Silence means unsure, unsure means yes", decision: "Answers are yes, no or unsure. A “no” must carry answeredBy: owner and the owner's words.", why: "A keyword that does not match is not evidence that a risk is absent. Requiring a quote makes a model's invented “no” a visible act that the owner reads again in the summary.", rejected: "Inferring answers from the idea. Keyword lists always miss something.", cost: "Unsure users get longer specs. A model can still fabricate a quote; the summary lists every “no” so you can catch it. The website records its own wording when you click No." },
      { title: "Fourteen plain questions", decision: "Ten from version 2, plus real-world harm, people seeing each other's content, two people wanting one thing, and dependence on outside services.", why: "Each new one maps to failures no other question covered: unsafe advice or control, abuse, double booking, and hung third-party calls.", rejected: "Industry questionnaires. An owner cannot answer “are you in PCI scope?”, but can answer “will people pay?”.", cost: "Fourteen questions takes a few minutes, and the list is still not complete. Accessibility law, export controls and sector rules need a person." },
      { title: "Safety text is fixed and copied exactly", decision: "Requirements live in packs.json. A changed statement or criterion is an error. App-specific detail goes in inThisApp.", why: "Models under pressure to finish simplify rules. Exact matching is blunt and cannot be talked round.", rejected: "Allowing paraphrase judged by a second model.", cost: "Wording is occasionally stiff, and a rule that truly does not fit needs a waiver." },
      { title: "The owner can waive, visibly", decision: "A waiver needs a reason and acceptedBy: owner, and appears in every check and in the summary.", why: "A rule nobody can override gets the whole system abandoned. A silent override is worse.", rejected: "No waivers, or a global “skip safety” switch.", cost: "A determined owner can waive everything. It is their product and their decision, on the record." },
      { title: "Baselines depend on what you are building", decision: "Everything gets run-from-fresh and input/outage handling. Screens get accessibility. Services and command tools get documented, actionable errors.", why: "Version 2 demanded a 360px phone layout of a scheduled script, which forces a pointless waiver and teaches people that waivers are normal.", rejected: "One baseline for all.", cost: "The model has to choose surfaces correctly; a wrong choice changes which baseline applies." },
      { title: "Levels stay coarse", decision: "Essential, careful or critical, from the active questions. Critical adds advice to get a qualified human review.", why: "An owner can follow why. A weighted score cannot be audited by the person it protects.", rejected: "Numeric tiers with stage caps, which can lower rigour because someone called a real product a prototype.", cost: "Little nuance. The level does not measure scale." },
    ],
  },
  {
    id: "proof",
    title: "Verification",
    intro: "What counts as evidence that something works.",
    items: [
      { title: "Proof is an executed test named after the criterion", decision: "A passing result in a JUnit XML or Vitest/Jest JSON report, with [ID] or ac_ID in its name. Skipped and todo do not count.", why: "Reports list what actually ran, in any language. Reading source code to guess is complex and easy to fool.", rejected: "Scanning source for comments or annotations.", cost: "A test can carry the tag and assert nothing useful. This is a floor. Critical tests need a person to read them." },
      { title: "One criterion per test", decision: "A result naming several criteria is ignored as proof, though its failure still counts.", why: "Otherwise one empty test satisfies everything, which I reproduced.", rejected: "Allowing a few related ids per test. Any limit above one is arbitrary.", cost: "Some duplication in tests. Data-driven tests need one tagged case per criterion." },
      { title: "Proof follows finished slices", decision: "Tasks are todo, building or done. Normal CI requires proof only for requirements whose tasks are all done. A version tag requires all of them.", why: "A gate that is red from day one gets switched off. A gate that is green while finished work is unproven is useless. This is both in the right order.", rejected: "Requiring everything always (version 2), or only warning about missing proof.", cost: "An agent can leave a task unmarked to avoid the requirement. The release check closes that, so do tag your releases." },
      { title: "Some things only a person can check", decision: "A criterion can say verify: manual. It is satisfied by a recorded name, date and result.", why: "Screen reader use, a fresh-machine setup and a manual override cannot honestly be automated by most small teams.", rejected: "Pretending an automated test covers them.", cost: "A record can be invented. The instruction is to record only what a person reports, and Git shows who added it." },
      { title: "CI owns the commands and deletes old reports", decision: "Install, test and report path are in the approved spec. CI removes any existing report, runs them, then reads the result.", why: "The user edits no workflow, a committed or hand-written report is never trusted, and changing the test command needs re-approval.", rejected: "A workflow template with a line to edit by hand.", cost: "An owner cannot judge whether a command is sound. A command that writes a fake report would pass, so review it once. Toolchains beyond those on GitHub's standard runner need an extra setup step." },
    ],
  },
  {
    id: "change",
    title: "Approval and change",
    intro: "Making the plan stable without freezing it.",
    items: [
      { title: "Fingerprint every item except progress", decision: "Each section, requirement and task is hashed separately in canonical form. Task status and manual check records are excluded.", why: "The error can say “changed: requirement PAY-2, design” instead of “something changed”. Reformatting never trips it, and building never needs re-approval.", rejected: "A single hash of part of the file (missed edits), or hashing raw bytes (breaks on whitespace).", cost: "This is a tripwire, not a signature. Anyone who can edit the file can re-approve. Review spec.json changes in Git." },
      { title: "A written change protocol", decision: "Step 6 covers impact, re-asking risk questions, stable ids, re-approval, and the difference between a bug and a change.", why: "Most of a product's life is after version 1, and new features are where a “no” quietly becomes a “yes”.", rejected: "Starting a fresh spec each time.", cost: "Some ceremony for small changes." },
      { title: "Never overwrite the user's own instructions", decision: "render replaces AGENTS.md and CLAUDE.md only if they carry the kit's marker.", why: "People adopting this into an existing project already have them.", rejected: "Always writing, or never writing.", cost: "In that case you add one pointer line yourself." },
    ],
  },
  {
    id: "delivery",
    title: "Files, code and website",
    intro: "Keeping adoption and maintenance small.",
    items: [
      { title: "The kit folder mirrors the target project", decision: "Copying kit/ gives AGENTS.md, CLAUDE.md, .github/workflows/spec.yml and a spec-designer/ folder.", why: "Nothing to move or edit, and the kit's own files stay out of your application's way.", rejected: "A flat folder with a separate ci/ file.", cost: "The .github folder is hidden in some file managers. The instructions mention it." },
      { title: "Zero dependencies in the kit", decision: "Plain Node, version 18 or newer. One engine file of pure functions.", why: "Nothing to install or audit, matching your repository's own rule. The website imports the same file, so browser and CI cannot disagree.", rejected: "A schema library and a test-report parser.", cost: "The JUnit reader is a focused parser, not a full XML library. It was checked against real Vitest and pytest output, and the Node runner in end-to-end tests." },
      { title: "A committed single file with a sync test", decision: "SPEC-DESIGNER.md is generated, checked in and compared in the self-test.", why: "The people who need it cannot generate it.", rejected: "Generating on demand.", cost: "Run bundle after editing a protocol file, or the test fails." },
      { title: "A website that is also the checker", decision: "Idea form, checker, approval, packet download and these explanations, all in the browser. Your text is not sent anywhere.", why: "It gives people without Node the same checks as everyone else.", rejected: "Documentation only.", cost: "It does not save your work. Download your spec.json." },
      { title: "A small upstream patch only", decision: "Two health cues, one test, the kit's tests added to npm test, a README line and a changelog entry.", why: "Each engine change needs to be justified against its existing tests. These fix reproduced misses and the full npm run check passes with them.", rejected: "Turning every undetected risk into a question. I think it is right, but it changes behaviour you should decide on.", cost: "Offline intake can still miss risks phrased in new ways." },
    ],
  },
];

/** Where each principle is enforced, and how strongly. */
export const principles: [string, string, "Code" | "Model" | "Person"][] = [
  ["Scope control and non-goals", "At least three non-goals and a success measure", "Code"],
  ["Small vertical slices", "Five requirements per task at most, each with a demo", "Code"],
  ["Design for failure", "Every requirement has a failure case", "Code"],
  ["Least privilege", "Each action says who may do it and what it refuses", "Code"],
  ["Data minimisation", "Each field needs a purpose and retention", "Code"],
  ["Idempotency and concurrency", "Fixed requirements when money, messages or scarce items apply", "Code"],
  ["Readable contrast", "Text contrast computed at 4.5:1", "Code"],
  ["Complete interface states", "Loading, empty, error, success per screen", "Code"],
  ["Traceability", "Criterion to task to executed test", "Code"],
  ["Change control", "Per-item approval fingerprints", "Code"],
  ["Sound architecture and trade-offs", "Decision, reason and rejected option are required; their quality is not judged", "Model"],
  ["Threat thinking", "The challenge step's nine questions", "Model"],
  ["Accessibility beyond contrast", "Manual criterion with a screen reader", "Person"],
  ["Is it the right product?", "Owner summary and acceptance checklist", "Person"],
  ["Legal and regulatory fit", "Named for a qualified person to confirm", "Person"],
];

export const limits = [
  "The method has not been run against a live model here. The checker, gates and files are tested; the quality of what your chosen model writes is not. Before advertising it, run five real ideas through three models and keep the failures as test cases.",
  "Nobody non-technical has been watched using it. That is the most valuable test left.",
  "“PASS” means complete and consistent, or tagged tests ran. It never means secure, correct or legal.",
  "The website is checked by typecheck, build and automated tests. It was not tested in Safari, Firefox, on a real phone or with a screen reader.",
];
