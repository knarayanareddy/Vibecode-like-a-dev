export type Severity = "Critical" | "High" | "Medium" | "Low";
export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  evidence: string;
  fix: string;
}

export const kitFindings: Finding[] = [
  { id: "K1", severity: "Critical", title: "The no-install path points to a file that does not exist", evidence: "kit/README.md tells people to attach SPEC-DESIGNER.md. It is not in the repository. It can only be produced with `node tools/spec.mjs bundle`, which is what this audience cannot do.", fix: "The file is committed, and a test fails if it differs from the protocol files." },
  { id: "K2", severity: "Critical", title: "CI stays red for the whole build", evidence: "`prove` demands every must criterion. With the first slice perfectly tested, the example reported 38 criteria missing. protocol/5-build.md says missing proof for later tasks is expected, but ci/spec.yml fails on it.", fix: "Proof is required for tasks marked done. `--release`, run on version tags, requires everything." },
  { id: "K3", severity: "High", title: "One test can prove the entire product", evidence: "A single passing result whose name listed every criterion id was counted as 42 of 42 proven.", fix: "A test naming more than one criterion proves nothing, and the checker says so." },
  { id: "K4", severity: "High", title: "Much can change after approval without notice", evidence: "The fingerprint covered flags, requirements and waivers only. Replacing the idea after approval passed. Tasks and the hand-written documents were also outside it.", fix: "Everything except progress is fingerprinted, per item, and the error names what changed." },
  { id: "K5", severity: "High", title: "Empty plans pass", evidence: "Marking every product requirement “later” passed. So did one task covering everything, despite the promise of thin slices.", fix: "At least one must product requirement; at most five requirements per task." },
  { id: "K6", severity: "High", title: "Disciplines and design are requested but never checked", evidence: "The sixteen disciplines and the screen states exist only as prose in the protocol. validateSpec never looks for them.", fix: "They are fields in spec.json. Missing disciplines, missing screen states and low colour contrast are errors." },
  { id: "K7", severity: "Medium", title: "Six documents written by hand can disagree with the contract", evidence: "The model writes product, experience, technical, acceptance, summary and AGENTS files alongside spec.json. Nothing compares them.", fix: "The model writes spec.json only. All documents are rendered from it." },
  { id: "K8", severity: "Medium", title: "A to-do app is rejected", evidence: "The word “todo” in a criterion was reported as a missing or placeholder value.", fix: "Scaffolds use an unmistakable __FILL__ marker." },
  { id: "K9", severity: "Medium", title: "Some risks are never asked about or hinted", evidence: "Forum posts, insulin doses, tradesperson reviews and greenhouse heaters produced no “likely” flag. There was no question for physical harm, user content, contested bookings or outside services.", fix: "Four new questions with their own safety requirements, and broader hints. Unanswered still means unsure." },
  { id: "K10", severity: "Medium", title: "The pytest instructions cannot work", evidence: "Proof needs `[PAY-2.1]` in the test name. Python and Go function names cannot contain brackets or hyphens.", fix: "`ac_PAY_2_1` is accepted too. Verified with a real pytest report." },
  { id: "K11", severity: "Low", title: "Adoption leftovers", evidence: "Copying the folder drops the kit's own README, review notes and an upstream patch into the user's project. The workflow must be moved and edited by hand and uses unpinned actions. DECISIONS.md refers to “this website”, which is not in the repository.", fix: "The folder now mirrors the target layout. The workflow is in place, needs no edits and pins actions by commit." },
];

export const engineFindings: Finding[] = [
  { id: "E1", severity: "High", title: "Health wording still slips past the offline intake", evidence: "“Parents log their kids' allergies…” raised only regulated, not personal data. “Tracks my insulin doses” raised no risk at all. The earlier cues closely match the two example sentences they were written for.", fix: "Patched with health cues and a test. Keyword lists stay incomplete; the lasting fix is to make every undetected risk a question (recommended, not done)." },
  { id: "E2", severity: "Medium", title: "Domain extraction still picks the wrong nouns", evidence: "For the salon, the main entity is “deposit” and the actor is “appointment”.", fix: "Not patched. Newcomers are routed to the kit, where the model names the domain." },
  { id: "E3", severity: "Low", title: "Undetected risks are recorded as confident “false”", evidence: "Intake stores false with confidence 0.8 and status inferred for risks it simply did not match.", fix: "Not patched: it changes behaviour that your tests and users rely on. Your call; I recommend it." },
];

export const strengths = [
  "The compiler is deterministic: the same profile gives the same bytes.",
  "Acceptance criteria carry failure paths and test anchors.",
  "Deferred and skipped practices are listed rather than silently dropped.",
  "On Node 22 the suite passes: 609 passed, 1 skipped, plus 4 extension tests, at commit 6cba493.",
  "The v2 kit's core idea is right: the model writes, code checks, the owner approves, risk is never assumed absent. Version 3 keeps it.",
];
