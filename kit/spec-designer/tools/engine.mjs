// Pure functions shared by the command line and the tests.
// No imports, no dependencies, no clock, no randomness.

export const UI_SURFACES = ['web', 'mobile', 'desktop'];
export const SURFACES = [...UI_SURFACES, 'api', 'cli', 'automation'];
export const MARKER = '<!-- spec-designer -->';

const PLACEHOLDER = /__FILL__|\bTBD\b|\bFIXME\b|lorem ipsum/;
const list = (v) => (Array.isArray(v) ? v : []);
const filled = (v) => typeof v === 'string' && v.trim().length > 0 && !PLACEHOLDER.test(v);
const UNSAFE_COMMAND = /[\u0000-\u001f\u007f\u2028\u2029;&|<>`$]/;

/**
 * Splits a command string into a program and arguments. No shell is used, so
 * shell operators and substitutions are rejected instead of interpreted.
 * Quotes group text; backslash is an ordinary character. Shell operators are
 * rejected even inside quotes. Returns { argv, error }; error is null when the
 * command is safe to run.
 */
export function commandArgv(text) {
  const value = String(text ?? '');
  if (UNSAFE_COMMAND.test(value)) return { argv: [], error: 'shell operators, substitutions and line breaks are not allowed' };
  const argv = [];
  let word = null; // null: between words; '' or text: the word being built
  let quote = null;
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      word ??= '';
    } else if (/\s/.test(ch)) {
      if (word !== null) { argv.push(word); word = null; }
    } else {
      word = (word ?? '') + ch;
    }
  }
  if (quote) return { argv: [], error: 'a quote is not closed' };
  if (word !== null) argv.push(word);
  if (argv.length && !argv[0].trim()) return { argv: [], error: 'the first word must be a program name' };
  if (argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0])) return { argv: [], error: 'environment assignments (NAME=value) are not supported' };
  return { argv, error: null };
}

/**
 * On Windows, npm and npx are .cmd files that need a shell. Map them to Node
 * and the npm command script instead. Other .cmd/.bat programs are refused.
 * findNpmCli(name) returns the path to <name>-cli.js, or null if missing.
 * Returns { program, args, error }.
 */
export function windowsCommand(argv, execPath, findNpmCli) {
  const [program = '', ...args] = argv;
  const shim = /^(npm|npx)(?:\.cmd)?$/i.exec(program);
  if (shim) {
    const cli = findNpmCli(shim[1].toLowerCase());
    return cli
      ? { program: execPath, args: [cli, ...args], error: null }
      : { program: '', args: [], error: 'cannot find the npm command; use a command that starts with node' };
  }
  if (/\.(?:cmd|bat)$/i.test(program))
    return { program: '', args: [], error: `${program} is a Windows script that needs a shell; use a .js entry point or npm/npx` };
  return { program, args, error: null };
}

/**
 * SHA-256 of the UTF-8 text, as lowercase hex. Detects edits after approval.
 * It is not a signature: anyone with file access can approve again.
 */
export function fingerprint(text) {
  const bytes = new TextEncoder().encode(String(text));
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const size = Math.ceil((bytes.length + 9) / 64) * 64;
  const msg = new Uint8Array(size);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(size - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(size - 4, (bytes.length << 3) >>> 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < size; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + k[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e;
      e = (d + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** JSON with sorted keys, so reformatting a file never changes its fingerprint. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** What the owner approves: everything except progress (task status, manual check results). */
export function approvalItems(spec) {
  const items = {};
  for (const [key, value] of Object.entries(spec)) {
    if (['approval', 'manualChecks', 'requirements', 'tasks'].includes(key)) continue;
    items[key] = fingerprint(canonical(value));
  }
  for (const r of list(spec.requirements)) items[`requirement ${r.id}`] = fingerprint(canonical(r));
  for (const { status, ...t } of list(spec.tasks)) items[`task ${t.id}`] = fingerprint(canonical(t));
  items['requirement order'] = fingerprint(canonical(list(spec.requirements).map((r) => r?.id ?? null)));
  items['task order'] = fingerprint(canonical(list(spec.tasks).map((t) => t?.id ?? null)));
  return items;
}

export function approve(spec, by, date) {
  return { ...spec, approval: { by, date, items: approvalItems(spec) } };
}

export function changedSinceApproval(spec) {
  const before = spec.approval?.items ?? {};
  const now = approvalItems(spec);
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]);
}

/** Suggests answers from an idea. It can only say "likely" or "ask", never "no". */
export function suggestFlags(idea, packs) {
  return packs.flags.map((flag) => {
    const match = new RegExp(flag.cues, 'i').exec(String(idea ?? ''));
    return { key: flag.key, suggestion: match ? 'likely' : 'ask', evidence: match ? match[0] : null };
  });
}

export const isActive = (answer) => answer !== 'no';

export function levelFor(answers, packs) {
  const active = packs.flags.filter((f) => isActive(answers[f.key]));
  if (active.some((f) => f.level === 'critical')) return 'critical';
  return active.length ? 'careful' : 'essential';
}

export const hasUI = (surfaces) => list(surfaces).some((s) => UI_SURFACES.includes(s));

export function requiredRequirements(answers, surfaces, packs) {
  const headless = list(surfaces).some((s) => !UI_SURFACES.includes(s));
  return [
    ...packs.baseline.all,
    ...(hasUI(surfaces) ? packs.baseline.ui : []),
    ...(headless ? packs.baseline.headless : []),
    ...packs.flags.filter((f) => isActive(answers[f.key])).flatMap((f) => f.requirements)
  ];
}

/** A starting spec with every safety requirement already copied in. */
export function scaffoldSpec({ name = '__FILL__', idea = '__FILL__', owner = '__FILL__', surfaces = ['web'], answers = {}, words = {} }, packs) {
  const flags = {};
  for (const f of packs.flags) {
    const answer = answers[f.key] ?? 'unsure';
    flags[f.key] = { answer, answeredBy: answer === 'unsure' ? 'assumed' : 'owner', ownerWords: words[f.key] ?? '' };
  }
  const requirements = requiredRequirements(answers, surfaces, packs).map((r) => ({
    ...JSON.parse(JSON.stringify(r)),
    source: 'pack',
    priority: 'must',
    inThisApp: '__FILL__'
  }));
  const spec = {
    version: 3,
    project: { name, idea, owner, surfaces, level: levelFor(answers, packs) },
    flags,
    product: { users: '__FILL__', problem: '__FILL__', journey: ['__FILL__'], nonGoals: ['__FILL__'], successMeasure: '__FILL__', rules: ['__FILL__'] },
    data: { records: [] },
    actions: [{ name: '__FILL__', who: '__FILL__', refuses: '__FILL__' }],
    disciplines: Object.fromEntries(packs.disciplines.map((d) => [d.key, { decision: '__FILL__', why: '__FILL__', rejected: '__FILL__' }])),
    requirements,
    tasks: [],
    commands: { install: '__FILL__', test: '__FILL__', report: 'test-results.xml' },
    openQuestions: [],
    waivers: [],
    manualChecks: [],
    approval: null
  };
  if (hasUI(surfaces))
    spec.design = {
      tone: '__FILL__',
      colors: { background: '#ffffff', text: '#1a1a1a', accent: '#1d4ed8', onAccent: '#ffffff' },
      fonts: { heading: '__FILL__', body: '__FILL__' },
      screens: [{ name: '__FILL__', purpose: '__FILL__', primaryAction: '__FILL__', loading: '__FILL__', empty: '__FILL__', error: '__FILL__', success: '__FILL__' }]
    };
  return spec;
}

export function contrast(a, b) {
  const lum = (hex) => {
    const h = hex.slice(1);
    const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const v = parseInt(full.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PERSONAL_FIELD = /e-?mail|phone|address|birth|\bdob\b|(full|first|last|customer|owner|parent|child)[ _-]?name|photo|location/i;
const SENSITIVE_FIELD = /allerg|health|medic|diagnos|passport|\bssn\b|national[ _-]?id|biometric|religio|insulin|glucose|dose/i;

/** Checks a spec. Returns { errors, warnings }. Never throws on malformed input. */
export function validateSpec(spec, packs) {
  const errors = [];
  const warnings = [];
  const fail = (m) => errors.push(m);
  if (!spec || typeof spec !== 'object' || spec.version !== 3)
    return { errors: ['spec.json must have "version": 3'], warnings };

  const need = (value, where) => { if (!filled(value)) fail(`${where} is empty or still a placeholder`); };
  const project = spec.project ?? {};
  for (const key of ['name', 'idea', 'owner']) need(project[key], `project.${key}`);
  const surfaces = list(project.surfaces);
  if (!surfaces.length || surfaces.some((s) => !SURFACES.includes(s)))
    fail(`project.surfaces must list one or more of: ${SURFACES.join(', ')}`);
  const ui = hasUI(surfaces);

  // 1. Risk answers
  const answers = {};
  for (const f of packs.flags) {
    const entry = spec.flags?.[f.key];
    if (!entry || !['yes', 'no', 'unsure'].includes(entry.answer)) { fail(`flags.${f.key} needs an answer of yes, no or unsure`); continue; }
    answers[f.key] = entry.answer;
    if (entry.answer === 'no' && (entry.answeredBy !== 'owner' || !filled(entry.ownerWords)))
      fail(`flags.${f.key} is "no" without the owner's own answer (needs answeredBy "owner" and ownerWords)`);
    if (entry.answer === 'unsure') warnings.push(`${f.title}: not sure, so the safety rules apply`);
  }
  const level = levelFor(answers, packs);
  if (project.level !== level) fail(`project.level must be "${level}" for these answers`);

  // 2. Product
  const product = spec.product ?? {};
  for (const key of ['users', 'problem', 'successMeasure']) need(product[key], `product.${key}`);
  for (const [key, min] of [['journey', 2], ['nonGoals', 3], ['rules', 1]]) {
    const items = list(product[key]);
    if (items.length < min) fail(`product.${key} needs at least ${min} item(s)`);
    items.forEach((v, i) => need(v, `product.${key}[${i}]`));
  }

  // 3. Design
  if (ui) {
    const design = spec.design ?? {};
    need(design.tone, 'design.tone');
    need(design.fonts?.heading, 'design.fonts.heading');
    need(design.fonts?.body, 'design.fonts.body');
    const c = design.colors ?? {};
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
    const bad = ['background', 'text', 'accent', 'onAccent'].filter((k) => !hex.test(c[k] ?? ''));
    if (bad.length) fail(`design.colors needs hex values for: ${bad.join(', ')}`);
    else
      for (const [fg, bg] of [['text', 'background'], ['onAccent', 'accent']]) {
        const ratio = contrast(c[fg], c[bg]);
        if (ratio < 4.5) fail(`design.colors.${fg} on ${bg} has contrast ${ratio.toFixed(2)}:1; it needs at least 4.5:1`);
      }
    if (!list(design.screens).length) fail('design.screens is empty: list every screen');
    list(design.screens).forEach((s, i) => {
      for (const key of ['name', 'purpose', 'primaryAction', 'loading', 'empty', 'error', 'success'])
        need(s?.[key], `screen ${s?.name || i + 1}: ${key}`);
    });
  }

  // 4. Data, cross-checked against the risk answers
  if (!Array.isArray(spec.data?.records)) fail('data.records must be a list (empty only if nothing is stored)');
  for (const record of list(spec.data?.records)) {
    need(record.name, 'data record name');
    if (!list(record.fields).length) fail(`record ${record.name} has no fields`);
    for (const field of list(record.fields)) {
      const at = `${record.name}.${field.name}`;
      need(field.name, `field name in ${record.name}`);
      need(field.purpose, `${at} purpose`);
      need(field.keep, `${at} keep (how long)`);
      if (!['none', 'personal', 'sensitive'].includes(field.sensitivity)) { fail(`${at} sensitivity must be none, personal or sensitive`); continue; }
      if (field.sensitivity !== 'none' && answers.personalData === 'no') fail(`${at} is ${field.sensitivity} data, but the personal information answer is "no"`);
      if (field.sensitivity === 'sensitive' && answers.sensitiveData === 'no') fail(`${at} is sensitive data, but the sensitive information answer is "no"`);
      const text = `${field.name}`.replace(/([a-z])([A-Z])/g, '$1 $2');
      if (SENSITIVE_FIELD.test(text) && field.sensitivity !== 'sensitive') warnings.push(`${at} looks sensitive but is marked "${field.sensitivity}"`);
      else if (PERSONAL_FIELD.test(text) && field.sensitivity === 'none') warnings.push(`${at} looks personal but is marked "none"`);
    }
  }

  // 5. Actions
  if (!list(spec.actions).length) fail('actions is empty: list everything a person or system can do');
  list(spec.actions).forEach((a, i) => { for (const key of ['name', 'who', 'refuses']) need(a?.[key], `action ${a?.name || i + 1}: ${key}`); });

  // 6. Disciplines: none may be silent
  for (const d of packs.disciplines) {
    const entry = spec.disciplines?.[d.key];
    const mandatory = d.always || (d.ui && ui) || list(d.flags).some((k) => isActive(answers[k]));
    if (!entry) { fail(`disciplines.${d.key} (${d.title}) is missing`); continue; }
    if (entry.notNeeded !== undefined) {
      if (mandatory) fail(`disciplines.${d.key} applies to this product and cannot be marked notNeeded`);
      else need(entry.notNeeded, `disciplines.${d.key}.notNeeded (the reason)`);
    } else for (const key of ['decision', 'why', 'rejected']) need(entry[key], `disciplines.${d.key}.${key}`);
  }

  // 7. Requirements
  const byId = new Map();
  const acIds = new Set();
  for (const r of list(spec.requirements)) {
    if (!/^[A-Z]{2,5}-\d+$/.test(r?.id ?? '')) { fail(`bad requirement id: ${r?.id}`); continue; }
    if (byId.has(r.id)) fail(`duplicate requirement id ${r.id}`);
    byId.set(r.id, r);
    need(r.title, `${r.id} title`);
    need(r.statement, `${r.id} statement`);
    if (!['must', 'later'].includes(r.priority)) fail(`${r.id} priority must be "must" or "later"`);
    if (!['product', 'pack'].includes(r.source)) fail(`${r.id} source must be "product" or "pack"`);
    const ac = list(r.acceptance);
    if (!ac.some((a) => a.kind === 'failure')) fail(`${r.id} has no failure case (what happens when it goes wrong?)`);
    if (r.source === 'product' && !ac.some((a) => a.kind === 'success')) fail(`${r.id} has no success case`);
    for (const a of ac) {
      if (!new RegExp(`^${r.id}\\.\\d+$`).test(a.id ?? '')) fail(`${r.id}: criterion id "${a.id}" must look like "${r.id}.1"`);
      if (acIds.has(a.id)) fail(`duplicate criterion id ${a.id}`);
      acIds.add(a.id);
      if (!['success', 'failure'].includes(a.kind)) fail(`${a.id} kind must be "success" or "failure"`);
      if (a.verify !== undefined && !['test', 'manual'].includes(a.verify)) fail(`${a.id} verify must be "test" or "manual"`);
      for (const part of ['given', 'when', 'then']) need(a[part], `${a.id} "${part}"`);
    }
    if (r.source === 'pack') need(r.inThisApp, `${r.id}.inThisApp (which screens and records it covers)`);
  }
  if (!list(spec.requirements).some((r) => r.source === 'product' && r.priority === 'must'))
    fail('there is no "must" product requirement: the spec does not say what version 1 does');

  const waived = new Set();
  for (const w of list(spec.waivers)) {
    if (!w.id || !filled(w.reason) || w.acceptedBy !== 'owner') fail(`waiver ${w.id ?? '?'} needs id, reason and acceptedBy "owner"`);
    else { waived.add(w.id); warnings.push(`WAIVED ${w.id}: ${w.reason}`); }
  }
  for (const req of requiredRequirements(answers, surfaces, packs)) {
    if (waived.has(req.id)) continue;
    const have = byId.get(req.id);
    if (!have) { fail(`missing safety requirement ${req.id} (${req.title})`); continue; }
    if (have.priority !== 'must') fail(`${req.id} is a safety requirement and cannot be postponed without a waiver`);
    if (have.source !== 'pack') fail(`${req.id} source must be "pack"`);
    if (have.title !== req.title) fail(`${req.id} title was reworded; copy it exactly from packs.json`);
    if (have.statement !== req.statement) fail(`${req.id} statement was reworded; copy it exactly from packs.json`);
    for (const a of req.acceptance) {
      const mine = list(have.acceptance).find((x) => x.id === a.id);
      if (!mine || ['kind', 'verify', 'given', 'when', 'then'].some((k) => mine[k] !== a[k]))
        fail(`${a.id} was removed or reworded; copy it exactly from packs.json and put app detail in "inThisApp"`);
    }
  }

  // 8. Plan and commands
  const planned = new Set();
  const taskIds = new Set();
  if (!list(spec.tasks).length) fail('tasks is empty: plan the build in small slices');
  for (const t of list(spec.tasks)) {
    if (!t.id || taskIds.has(t.id)) fail(`task ids must be present and unique: ${t.id}`);
    taskIds.add(t.id);
    need(t.title, `${t.id} title`);
    need(t.demo, `${t.id} demo (what the owner will see)`);
    if (!['todo', 'building', 'done'].includes(t.status)) fail(`${t.id} status must be todo, building or done`);
    if (t.status !== 'todo' && !spec.approval) fail(`${t.id} was started before the owner approved the spec`);
    if (!list(t.requirements).length) fail(`${t.id} builds no requirement`);
    if (list(t.requirements).length > 5) fail(`${t.id} covers ${t.requirements.length} requirements; split it (5 at most) so it can be demonstrated`);
    for (const id of list(t.requirements)) {
      if (!byId.has(id)) fail(`${t.id} refers to unknown requirement ${id}`);
      planned.add(id);
    }
  }
  for (const r of byId.values())
    if (r.priority === 'must' && !waived.has(r.id) && !planned.has(r.id)) fail(`${r.id} is a "must" but no task builds it`);
  for (const key of ['test', 'report']) need(spec.commands?.[key], `commands.${key}`);
  if (typeof spec.commands?.install !== 'string' || PLACEHOLDER.test(spec.commands.install)) fail('commands.install must be a command (or empty text if nothing to install)');
  for (const key of ['install', 'test']) {
    const text = spec.commands?.[key];
    if (typeof text !== 'string' || !text.trim()) continue;
    const parsed = commandArgv(text);
    if (parsed.error) fail(`commands.${key} must be a simple command without a shell: ${parsed.error}`);
  }
  if (!/^[\w./-]+$/.test(spec.commands?.report ?? '') || /(^\/|\.\.)/.test(spec.commands?.report ?? '') || /(^|\/)spec\.json$/.test(spec.commands?.report ?? ''))
    fail('commands.report must be a plain file path inside the project, such as test-results.xml');

  for (const q of list(spec.openQuestions)) {
    if (q.blocking && !filled(q.answer)) fail(`blocking question not answered: ${q.question}`);
    else if (!q.answer) warnings.push(`Assumption: ${q.question} Using: ${q.default ?? 'nothing'}`);
  }

  if (!spec.approval) warnings.push('Not yet approved by the owner');
  else {
    const changed = changedSinceApproval(spec);
    if (changed.length) fail(`changed after the owner approved: ${changed.join(', ')}. Review the change and approve again`);
  }
  return { errors, warnings };
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Reads a Vitest/Jest JSON report or a JUnit XML report into [{ name, status }]. */
export function readTestReport(text) {
  const trimmed = String(text).trim();
  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed);
    return list(json.testResults).flatMap((file) =>
      list(file.assertionResults).map((a) => ({
        name: a.fullName ?? a.title ?? '',
        status: a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped'
      }))
    );
  }
  const clean = trimmed.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const results = [];
  const testcase = /<testcase\b((?:[^>"'/]|"[^"]*"|'[^']*'|\/(?!>))*)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of clean.matchAll(testcase)) {
    const attr = (n) => decode(new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(m[1])?.[1] ?? '');
    const body = m[2] ?? '';
    const status = /<(failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    results.push({ name: `${attr('classname')} ${attr('name')}`, status });
  }
  return results;
}

/** Criterion ids named by a test: "[PAY-2.1]", or "ac_PAY_2_1" where brackets are not allowed. */
export function tagsIn(name) {
  const tags = new Set();
  for (const m of name.matchAll(/\[([A-Z]{2,5}-\d+\.\d+)\]|(?<![A-Za-z])ac_([A-Z]{2,5})_(\d+)_(\d+)(?!\d)/g))
    tags.add(m[1] ?? `${m[2]}-${m[3]}.${m[4]}`);
  return [...tags];
}

/**
 * Normal mode requires proof only for requirements whose tasks are all "done".
 * Release mode requires proof for every "must" criterion.
 */
export function proveSpec(spec, results, { release = false } = {}) {
  const waived = new Set(list(spec.waivers).map((w) => w.id));
  const out = { proven: [], failed: [], missing: [], pending: [], shared: [] };
  const tagged = new Map();
  for (const t of results) {
    const tags = tagsIn(t.name);
    if (tags.length > 1) out.shared.push(t.name.trim());
    for (const id of tags) {
      const entry = tagged.get(id) ?? { passed: false, failed: false };
      if (t.status === 'failed') entry.failed = true;
      if (t.status === 'passed' && tags.length === 1) entry.passed = true;
      tagged.set(id, entry);
    }
  }
  for (const r of list(spec.requirements).filter((x) => x.priority === 'must' && !waived.has(x.id))) {
    const tasks = list(spec.tasks).filter((t) => list(t.requirements).includes(r.id));
    const due = release || (tasks.length > 0 && tasks.every((t) => t.status === 'done'));
    for (const a of r.acceptance) {
      const test = tagged.get(a.id);
      const manual = list(spec.manualChecks).filter((c) => c.id === a.id).pop();
      if (test?.failed || (a.verify === 'manual' && manual?.result === 'fail')) out.failed.push(a.id);
      else if (a.verify === 'manual' ? manual?.result === 'pass' && filled(manual.by) && filled(manual.date) : test?.passed) out.proven.push(a.id);
      else (due ? out.missing : out.pending).push(a.id);
    }
  }
  return out;
}

const bullets = (items) => list(items).map((x) => `- ${x}`).join('\n') || '- None';
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const doc = (title, ...parts) => `# ${title}\n\n> Generated from specs/spec.json. Do not edit: change spec.json and render again.\n\n${parts.filter(Boolean).join('\n\n')}\n`;

/** Renders the whole human-readable packet from spec.json, so documents can never drift from it. */
export function renderPacket(spec, packs) {
  const p = spec.project;
  const ui = hasUI(p.surfaces);
  const reqs = list(spec.requirements);
  const must = reqs.filter((r) => r.priority === 'must');
  const approval = spec.approval ? `Approved by ${spec.approval.by} on ${spec.approval.date}.` : '**NOT YET APPROVED. Do not build.**';
  const decided = (keys) => keys.map((key) => {
    const d = packs.disciplines.find((x) => x.key === key);
    const e = spec.disciplines?.[key] ?? {};
    return e.notNeeded !== undefined
      ? `### ${d.title}\nNot needed: ${e.notNeeded}`
      : `### ${d.title}\n**Decision:** ${e.decision}\n\n**Why:** ${e.why}\n\n**Rejected:** ${e.rejected}`;
  }).join('\n\n');
  const criteria = (r) => list(r.acceptance).map((a) => `- **[${a.id}]** (${a.kind}${a.verify === 'manual' ? ', checked by a person' : ''}) Given ${a.given}, when ${a.when}, then ${a.then}.`).join('\n');
  const requirement = (r) => `### ${r.id}: ${r.title} (${r.priority})\n${r.statement}${r.inThisApp ? `\n\n*In this product:* ${r.inThisApp}` : ''}\n\n${criteria(r)}`;
  const noes = packs.flags.filter((f) => spec.flags?.[f.key]?.answer === 'no');

  const files = {};
  files['specs/OWNER-SUMMARY.md'] = doc(`${p.name}: what you are approving`,
    approval,
    `**Your idea:** ${p.idea}`,
    `**Who it is for:** ${spec.product.users}\n\n**The problem:** ${spec.product.problem}\n\n**We will know it works when:** ${spec.product.successMeasure}`,
    `## What version 1 does\n${bullets(must.filter((r) => r.source === 'product').map((r) => r.title))}`,
    `## What it will not do\n${bullets([...list(spec.product.nonGoals), ...reqs.filter((r) => r.priority === 'later').map((r) => `${r.title} (later)`)])}`,
    `## Your rules\n${bullets(spec.product.rules)}`,
    `## Care level: ${p.level}\nProtections switched on:\n${bullets(packs.flags.filter((f) => isActive(spec.flags?.[f.key]?.answer)).map((f) => `${f.title}${spec.flags[f.key].answer === 'unsure' ? ' (you were not sure)' : ''}`))}`,
    `## Check these: you said "no"\n${bullets(noes.map((f) => `${f.question} You said: "${spec.flags[f.key].ownerWords}"`))}`,
    list(spec.waivers).length ? `## Protections you turned off\n${bullets(spec.waivers.map((w) => `${w.id}: ${w.reason}`))}` : '',
    `## Cost\n${spec.disciplines.cost.decision}`,
    `## Assumptions and open questions\n${bullets(list(spec.openQuestions).map((q) => `${q.question} ${q.answer ? `Answer: ${q.answer}` : `Assuming: ${q.default}`}`))}`,
    `## Build plan\n${table(['Step', 'What gets built', 'What you will see', 'Status'], list(spec.tasks).map((t) => [t.id, t.title, t.demo, t.status]))}`);

  files['specs/product.md'] = doc(`${p.name}: product requirements`,
    `## Main journey\n${list(spec.product.journey).map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `## Business rules\n${bullets(spec.product.rules)}`,
    `## Product requirements\n\n${reqs.filter((r) => r.source === 'product').map(requirement).join('\n\n')}`,
    `## Safety requirements\n\n${reqs.filter((r) => r.source === 'pack').map(requirement).join('\n\n')}`,
    decided(['product', 'measurement']));

  if (ui) {
    const d = spec.design;
    files['specs/experience.md'] = doc(`${p.name}: design brief`,
      'Paste this whole file into a design tool. Design every screen **and every state**. Use sample data only. Do not add screens or features that are not listed.',
      `**Product:** ${p.idea}\n\n**For:** ${spec.product.users}\n\n**Tone:** ${d.tone}`,
      `## Tokens\n${table(['Token', 'Value'], [...Object.entries(d.colors), ['heading font', d.fonts.heading], ['body font', d.fonts.body]])}`,
      `## Screens\n\n${d.screens.map((s) => `### ${s.name}\n${s.purpose}\n\n- Primary action: ${s.primaryAction}\n- Loading: ${s.loading}\n- Empty: ${s.empty}\n- Error: ${s.error}\n- Success: ${s.success}`).join('\n\n')}`,
      decided(['experience', 'visual', 'accessibility', 'content', 'localisation']));
  }

  files['specs/technical.md'] = doc(`${p.name}: technical design`,
    `## Data\n${list(spec.data.records).length ? spec.data.records.map((r) => `### ${r.name}\n${table(['Field', 'Sensitivity', 'Why we keep it', 'How long'], r.fields.map((f) => [f.name, f.sensitivity, f.purpose, f.keep]))}`).join('\n\n') : 'Nothing is stored.'}`,
    `## Actions\n${table(['Action', 'Who may do it', 'What it refuses'], spec.actions.map((a) => [a.name, a.who, a.refuses]))}`,
    decided(['domain', 'data', 'architecture', 'interfaces', 'security', 'privacy', 'reliability', 'performance', 'testing', 'delivery', 'operations', 'cost', 'ai', ...(ui ? [] : ['content', 'localisation'])]),
    `## Commands\n\n\`\`\`\ninstall: ${spec.commands.install || '(nothing)'}\ntest:    ${spec.commands.test}\nreport:  ${spec.commands.report}\n\`\`\``);

  const manual = must.flatMap((r) => r.acceptance.filter((a) => a.verify === 'manual'));
  files['specs/acceptance.md'] = doc(`${p.name}: try it yourself`,
    'Work through this on a phone or computer before release. Tick a box only after you have seen it happen.',
    `## The main journey\n${list(spec.product.journey).map((s) => `- [ ] ${s}`).join('\n')}`,
    `## What each step should show\n${list(spec.tasks).map((t) => `- [ ] ${t.id}: ${t.demo}`).join('\n')}`,
    `## Checks only a person can do\nAfter each, ask your agent to record the result in \`manualChecks\` with your name and the date.\n${manual.map((a) => `- [ ] **${a.id}** Given ${a.given}, when ${a.when}, then ${a.then}.`).join('\n')}`,
    `## Try to break it\n${must.filter((r) => r.source === 'product').flatMap((r) => r.acceptance.filter((a) => a.kind === 'failure')).map((a) => `- [ ] Given ${a.given}, when ${a.when}, then ${a.then}.`).join('\n')}`);

  files['AGENTS.md'] = `${MARKER}
# ${p.name}: instructions for coding agents

${approval}

Read in order: \`specs/spec.json\` (the contract), \`specs/product.md\`, ${ui ? '`specs/experience.md`, ' : ''}\`specs/technical.md\`. Then follow \`spec-designer/protocol/5-build.md\`.

## Rules
- Do not write application code unless the spec is approved.
- Build one task at a time, in order. Stop after each and show its demo.
- Name each test with exactly one criterion id: \`[PAY-2.1] ...\` (or \`ac_PAY_2_1\` where brackets are not allowed).
- Never skip, delete or weaken a test. Never edit a requirement to match the code.
- No secrets in code, chat or logs. No real customer data or live payment keys before release.
- You may change \`tasks[].status\` and add \`manualChecks\` a person reported. Any other change to spec.json needs the owner's approval again.

## Commands
\`\`\`
node spec-designer/tools/spec.mjs check
node spec-designer/tools/spec.mjs ci
node spec-designer/tools/spec.mjs ci --release
\`\`\`
`;
  files['CLAUDE.md'] = `${MARKER}\n@AGENTS.md\n`;
  files['specs/spec.json'] = `${JSON.stringify(spec, null, 2)}\n`;
  return files;
}

export const PROTOCOL = ['START-HERE.md', 'protocol/1-interview.md', 'protocol/2-design.md', 'protocol/3-write.md', 'protocol/4-challenge.md', 'protocol/5-build.md', 'protocol/6-change.md'];

/** Builds SPEC-DESIGNER.md, the one-file version for chat tools that cannot open a folder. */
export function bundle(files, packs) {
  const slim = { baseline: packs.baseline, flags: packs.flags.map(({ cues, ...f }) => f), disciplines: packs.disciplines };
  return [
    '# Spec Designer (single file)',
    'This one file is the whole method. Follow START-HERE below. Where it mentions another file, find that section in this document. The `tools/` folder is not included: never claim you ran a check. Tell the owner to give your finished spec.json to a coding agent or developer who can run `node spec-designer/tools/spec.mjs check`.',
    ...PROTOCOL.map((path) => `---\n\n<!-- file: ${path} -->\n\n${files[path].trim()}`),
    `---\n\n<!-- file: packs.json -->\n\nCopy safety requirements from here exactly, character for character.\n\n\`\`\`json\n${JSON.stringify(slim)}\n\`\`\``
  ].join('\n\n') + '\n';
}
