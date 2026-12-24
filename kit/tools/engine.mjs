// Pure functions shared by the command line tools, the tests and the website.
// No imports, no dependencies, no clock, no randomness.

/** Stable 53-bit hash (cyrb53). Detects spec edits after approval; it is not a security signature. */
export function fingerprint(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export const contractOf = (spec) =>
  JSON.stringify({ flags: spec.flags, requirements: spec.requirements, waivers: spec.waivers ?? [] });

/**
 * Reads an idea and suggests answers. It can only say "likely" or "ask".
 * It never says "no": a missing keyword is not evidence that a risk is absent.
 */
export function suggestFlags(idea, packs) {
  return packs.flags.map((flag) => {
    const match = new RegExp(flag.cues, 'i').exec(String(idea ?? ''));
    return { key: flag.key, suggestion: match ? 'likely' : 'ask', evidence: match ? match[0] : null };
  });
}

/** answers: { key: 'yes' | 'no' | 'unsure' }. Anything that is not an explicit "no" counts. */
export function isActive(answer) {
  return answer !== 'no';
}

export function levelFor(answers, packs) {
  const active = packs.flags.filter((f) => isActive(answers[f.key]));
  if (active.some((f) => f.level === 'critical')) return 'critical';
  return active.length ? 'careful' : 'essential';
}

export function requiredRequirements(answers, packs) {
  return [
    ...packs.baseline.requirements,
    ...packs.flags.filter((f) => isActive(answers[f.key])).flatMap((f) => f.requirements)
  ];
}

export function scaffoldSpec({ name, idea, answers }, packs) {
  const flags = {};
  for (const f of packs.flags) {
    const answer = answers[f.key] ?? 'unsure';
    flags[f.key] = { answer, answeredBy: answers[f.key] && answers[f.key] !== 'unsure' ? 'owner' : 'assumed', note: '' };
  }
  const requirements = requiredRequirements(answers, packs).map((r) => ({
    ...structuredClone(r),
    source: 'pack',
    priority: 'must',
    inThisApp: 'TODO: say which screens, records and actions this covers'
  }));
  return {
    version: 2,
    project: { name: name || 'TODO', idea: idea || 'TODO', owner: 'TODO', level: levelFor(answers, packs) },
    flags,
    requirements,
    tasks: [],
    openQuestions: [],
    waivers: [],
    approval: null
  };
}

const PLACEHOLDER = /\b(TODO|TBD|FIXME)\b|<[a-z][a-z _-]*>|lorem ipsum/i;

/** Structural check of a spec. Returns { errors, warnings }. */
export function validateSpec(spec, packs) {
  const errors = [];
  const warnings = [];
  const fail = (m) => errors.push(m);
  if (!spec || spec.version !== 2) return { errors: ['spec.json must have "version": 2'], warnings };

  for (const key of ['name', 'idea', 'owner']) {
    const v = spec.project?.[key];
    if (!v || PLACEHOLDER.test(v)) fail(`project.${key} is missing or still a placeholder`);
  }

  const answers = {};
  for (const f of packs.flags) {
    const entry = spec.flags?.[f.key];
    if (!entry || !['yes', 'no', 'unsure'].includes(entry.answer)) {
      fail(`flags.${f.key} needs an answer of yes, no or unsure`);
      continue;
    }
    answers[f.key] = entry.answer;
    if (entry.answer === 'no' && entry.answeredBy !== 'owner')
      fail(`flags.${f.key} is "no" but the owner did not say so (answeredBy must be "owner")`);
    if (entry.answer === 'unsure')
      warnings.push(`flags.${f.key} is unsure, so its safety requirements apply`);
  }
  const level = levelFor(answers, packs);
  if (spec.project?.level !== level) fail(`project.level must be "${level}" for these answers`);

  const requirements = Array.isArray(spec.requirements) ? spec.requirements : [];
  const byId = new Map();
  const acIds = new Set();
  for (const r of requirements) {
    if (!/^[A-Z]{2,5}-\d+$/.test(r.id ?? '')) { fail(`bad requirement id: ${r.id}`); continue; }
    if (byId.has(r.id)) fail(`duplicate requirement id ${r.id}`);
    byId.set(r.id, r);
    if (!r.title || !r.statement) fail(`${r.id} needs a title and a statement`);
    if (!['must', 'later'].includes(r.priority)) fail(`${r.id} priority must be "must" or "later"`);
    const ac = Array.isArray(r.acceptance) ? r.acceptance : [];
    if (!ac.length) fail(`${r.id} has no acceptance criteria`);
    if (!ac.some((a) => a.kind === 'failure')) fail(`${r.id} has no failure case (what happens when it goes wrong?)`);
    for (const a of ac) {
      if (!a.id?.startsWith(`${r.id}.`)) fail(`${r.id}: criterion id "${a.id}" must start with "${r.id}."`);
      if (acIds.has(a.id)) fail(`duplicate criterion id ${a.id}`);
      acIds.add(a.id);
      for (const part of ['given', 'when', 'then'])
        if (!a[part] || PLACEHOLDER.test(a[part])) fail(`${a.id} has a missing or placeholder "${part}"`);
    }
    if (r.inThisApp !== undefined && PLACEHOLDER.test(r.inThisApp)) fail(`${r.id}.inThisApp is still a placeholder`);
  }
  if (!requirements.some((r) => r.source === 'product'))
    fail('there are no product requirements (source "product"): the spec says nothing about what this app does');

  const waived = new Map();
  for (const w of spec.waivers ?? []) {
    if (!w.id || !w.reason || w.acceptedBy !== 'owner') fail(`waiver ${w.id ?? '?'} needs id, reason and acceptedBy "owner"`);
    else { waived.set(w.id, w); warnings.push(`${w.id} is waived by the owner: ${w.reason}`); }
  }
  for (const need of requiredRequirements(answers, packs)) {
    if (waived.has(need.id)) continue;
    const have = byId.get(need.id);
    if (!have) { fail(`missing safety requirement ${need.id} (${need.title})`); continue; }
    if (have.priority !== 'must') fail(`${need.id} is a safety requirement and cannot be postponed without a waiver`);
    for (const a of need.acceptance) {
      const mine = have.acceptance?.find((x) => x.id === a.id);
      if (!mine || mine.kind !== a.kind || mine.given !== a.given || mine.when !== a.when || mine.then !== a.then)
        fail(`${a.id} was removed or reworded; copy it exactly from packs.json and put app detail in "inThisApp"`);
    }
  }

  const planned = new Set();
  const taskIds = new Set();
  for (const t of spec.tasks ?? []) {
    if (!t.id || taskIds.has(t.id)) fail(`task ids must be present and unique: ${t.id}`);
    taskIds.add(t.id);
    if (!t.title || !t.demo) fail(`${t.id} needs a title and a "demo" the owner can see`);
    for (const id of t.requirements ?? []) {
      if (!byId.has(id)) fail(`${t.id} refers to unknown requirement ${id}`);
      planned.add(id);
    }
  }
  for (const r of requirements)
    if (r.priority === 'must' && !planned.has(r.id)) fail(`${r.id} is a "must" but no task builds it`);

  for (const q of spec.openQuestions ?? []) {
    if (q.blocking && !q.answer) fail(`blocking question not answered: ${q.question}`);
    else if (!q.answer) warnings.push(`open question (assuming "${q.default ?? 'nothing'}"): ${q.question}`);
  }

  if (!spec.approval) warnings.push('not yet approved by the owner');
  else if (spec.approval.fingerprint !== fingerprint(contractOf(spec)))
    fail('the spec changed after the owner approved it; review the change and approve again');

  return { errors, warnings };
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Reads a Vitest/Jest JSON report or a JUnit XML report into [{ name, status }]. */
export function readTestReport(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed);
    return (json.testResults ?? []).flatMap((file) =>
      (file.assertionResults ?? []).map((a) => ({
        name: a.fullName ?? a.title ?? '',
        status: a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped'
      }))
    );
  }
  const clean = trimmed.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const results = [];
  const testcase = /<testcase\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of clean.matchAll(testcase)) {
    const attr = (n) => decode(new RegExp(`\\b${n}="([^"]*)"`).exec(m[1])?.[1] ?? '');
    const body = m[2] ?? '';
    const status = /<(failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    results.push({ name: `${attr('classname')} ${attr('name')}`, status });
  }
  return results;
}

/** A criterion is proven when a test tagged [ID] ran and passed, and none tagged [ID] failed. */
export function proveSpec(spec, results) {
  const waived = new Set((spec.waivers ?? []).map((w) => w.id));
  const proven = [];
  const failed = [];
  const missing = [];
  for (const r of spec.requirements.filter((x) => x.priority === 'must' && !waived.has(x.id))) {
    for (const a of r.acceptance) {
      const mine = results.filter((t) => t.name.includes(`[${a.id}]`));
      if (mine.some((t) => t.status === 'failed')) failed.push(a.id);
      else if (mine.some((t) => t.status === 'passed')) proven.push(a.id);
      else if (a.manual && spec.manualChecks?.some((c) => c.id === a.id && c.by && c.date)) proven.push(a.id);
      else missing.push(a.id);
    }
  }
  return { proven, failed, missing };
}

/** Builds the one-file version of the kit for chat tools that cannot open a folder. */
export function bundle(files, packs) {
  const order = ['START-HERE.md', 'protocol/1-interview.md', 'protocol/2-design.md', 'protocol/3-write-the-spec.md', 'protocol/4-challenge.md', 'protocol/5-build.md'];
  const safety = JSON.stringify({ baseline: packs.baseline, flags: packs.flags.map(({ cues, ...f }) => f) });
  return [
    '# Spec Designer (single file)',
    'You are reading the kit in one file (the tools and worked example are not included). Follow START-HERE. Where it mentions another file, find that section below. You cannot run tools unless your environment allows it; never claim that you did.',
    ...order.map((path) => `\n\n---\n\n<!-- file: ${path} -->\n\n${files[path]}`),
    `\n\n---\n\n<!-- file: packs.json -->\n\nCopy safety requirements from this exactly.\n\n\`\`\`json\n${safety}\n\`\`\``
  ].join('\n\n');
}
