/**
 * Lexical test-quality signals shared by `vld verify`, the drift scanner and the
 * review protocol.
 *
 * factory/templates/spec-check.mjs carries an inline copy of every rule here
 * (it must stay standalone). The two copies must agree: a rule that exists in
 * only one checker is a rule an agent can route around by running the other.
 */

import path from 'node:path';

const HASH_COMMENT_EXT = new Set(['.py', '.rb', '.sh', '.exs', '.feature']);

/**
 * Blank comments and string literals so a test title (`'should add'`), a
 * comment (`// expect(x)`) or a fixture string cannot read as an assertion.
 * Newlines are preserved so line-anchored rules still line up.
 */
export function stripCommentsAndStrings(source, filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  const hash = HASH_COMMENT_EXT.has(ext);
  const pattern = hash
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g
    : /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
  return String(source ?? '').replace(pattern, (token) => {
    const newlines = token.replace(/[^\n]/g, '');
    if (token.startsWith('#') || token.startsWith('//') || token.startsWith('/*')) return newlines;
    const quote = token.startsWith('"""') || token.startsWith("'''") ? token.slice(0, 3) : token[0];
    return `${quote}${quote}${newlines}`;
  });
}

/**
 * Blank comments and mask string literals with deterministic per-value
 * placeholders (preserving quote style and newlines). Identical literals keep
 * equal tokens while distinct literals stay distinct, so `assert.equal('a', 'b')`
 * does not collapse to a self-comparison and comments/fixture strings like
 * `// assert.ok(true)` or `'expect(true).toBe(true)'` never read as code.
 * Template literals containing `${...}` are left unmasked.
 */
export function stripCommentsAndMaskStrings(source, filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  const hash = HASH_COMMENT_EXT.has(ext);
  const pattern = hash
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g
    : /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
  const ids = new Map();
  return String(source ?? '').replace(pattern, (token) => {
    const newlines = token.replace(/[^\n]/g, '');
    if (token.startsWith('#') || token.startsWith('//') || token.startsWith('/*')) return newlines;
    if (token.startsWith('`') && /\$\{/.test(token)) return token;
    const quote = token.startsWith('"""') || token.startsWith("'''") ? token.slice(0, 3) : token[0];
    let id = ids.get(token);
    if (id === undefined) {
      id = ids.size;
      ids.set(token, id);
    }
    return `${quote}__s${id}__${quote}${newlines}`;
  });
}

// Deliberately lexical. Bare `should` and bare comparison operators are not
// assertions: they match test titles and for-loops. Chai `.should.` /
// `should.equal(`, RSpec `should eq` and Go `if a != b { t.Fatalf(...) }` still
// read as assertions through their call shape.
export const ASSERTION_SIGNAL =
  /^[ \t]*assert\s+\S|\b(?:assert\s*!?\s*\(|assert_[a-z0-9_]+\s*!?\s*\(|assert\.[A-Za-z_]\w*\s*\(|assert[A-Z]\w*\s*\(|Assert\.[A-Z]\w*\s*\(|refute(?:_\w+)?\b|expect\s*\(|should\s*\.\s*\w+|should(?:_not)?\s+(?:eq|eql|equal|be|have|include|match|raise_error|contain)\b|require\.[A-Z]\w*\s*\(|[tbf]\.(?:Fatal|Fatalf|Error|Errorf|Fail|FailNow)\b|pytest\.raises|raises\s*\(|(?:rejects|throws)\s*\()|\.should\b/m;
// Shell and Gherkin steps have no assertion call; a comparison is the check.
const SCRIPT_COMPARISON = /!==|===|!=|==|<=|>=|\s-(?:eq|ne|lt|le|gt|ge)\s/;

/** Does this (scoped) test text contain an assertion once comments and strings are blanked? */
export function hasAssertionSignal(text, filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  const code = stripCommentsAndStrings(text, filePath);
  if (ASSERTION_SIGNAL.test(code)) return true;
  return (ext === '.sh' || ext === '.feature') && SCRIPT_COMPARISON.test(text);
}

// A skipped, todo'd, x-prefixed, conditionally skipped or disabled test.
export const SKIP_SIGNAL =
  /\b(?:test|it|describe|suite)\.(?:skip|todo|only)\s*\(|\.skipIf\s*\(|\bx(?:it|describe|test)\s*\(|\b(?:test|it|describe|suite)\s*\(\s*(?:(?:''|""|``|\w+)\s*,\s*)?\{[^{}]*\b(?:skip|todo)\s*:\s*(?!false\b|0\b|null\b|undefined\b)[^\s,}]|@(?:Disabled|Ignore)\b|\[Ignore\]|\bSkip\s*=\s*"|#\[ignore\b|\bpytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.(?:skip\w*|expectedFailure)\b|\bself\.skipTest\s*\(|\bthis\.skip\s*\(|\bt\.(?:skip|todo)\s*\(|\bt\.Skip(?:f|Now)?\s*\(|\bmarkTestSkipped\s*\(/;

const SUITE_SKIP_SIGNAL =
  /\b(?:describe|suite)\.(?:skip|todo|only|skipIf)\s*\(|\bxdescribe\s*\(|\b(?:describe|suite)\s*\(\s*(?:(?:''|""|``|\w+)\s*,\s*)?\{[^{}]*\b(?:skip|todo)\s*:\s*(?!false\b|0\b|null\b|undefined\b)[^\s,}]/;

const DECORATOR_LINE = /^(?:@[A-Za-z_][\w.]*(?:\(|$|\s)|#\[[^\]]+\]|\[(?:Fact|Theory|Test|TestMethod|DataTestMethod|Ignore|Skip)\b)/;
const REQ_COMMENT_LINE = /^(?:#(?!\[)|\/\/)\s*@req\b/;

/**
 * Return the test body together with any decorator/attribute lines immediately
 * attached above `startLine` (e.g. Python `@pytest.mark.skipif`, Java `@Disabled`,
 * Rust `#[ignore]`, C# `[Ignore]`), stepping over an inline `@req` comment
 * placed between the decorator and the declaration.
 */
export function testHeaderAndBody(lines, startLine, endLine) {
  let first = startLine;
  while (first > 0) {
    const prev = lines[first - 1].trim();
    if (DECORATOR_LINE.test(prev) || REQ_COMMENT_LINE.test(prev)) first -= 1;
    else break;
  }
  return lines.slice(first, endLine + 1).join('\n');
}

/** True when `startLine` sits inside a skipped/disabled/todo/only JS/TS suite block. */
export function hasEnclosingSkippedSuite(lines, startLine, filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  if (!['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'].includes(ext) || startLine <= 0) return false;
  const codeLines = stripCommentsAndStrings(lines.slice(0, startLine).join('\n'), filePath).split('\n');
  let depth = 0;
  let pending = false;
  const skippedDepths = [];
  for (const code of codeLines) {
    if (SUITE_SKIP_SIGNAL.test(code)) pending = true;
    for (const ch of code) {
      if (ch === '{') {
        depth += 1;
        if (pending) {
          skippedDepths.push(depth);
          pending = false;
        }
      } else if (ch === '}') {
        depth = Math.max(0, depth - 1);
        while (skippedDepths.length > 0 && skippedDepths[skippedDepths.length - 1] > depth) skippedDepths.pop();
      } else if (ch === ';' && pending) {
        pending = false;
      }
    }
  }
  return skippedDepths.length > 0;
}

/** Does this test source skip or disable a test (comments and strings ignored)? */
export function hasSkipSignal(source, filePath = '') {
  return SKIP_SIGNAL.test(stripCommentsAndStrings(source, filePath));
}

/**
 * Test names declared in one test file, for "is this name unique in the repo"
 * checks when a report carries names but no file locations.
 */
export function declaredTestNames(source) {
  const names = new Set();
  const text = String(source ?? '');
  for (const m of text.matchAll(/\b(?:test|it|specify)(?:\.(?:only|skip|todo|concurrent|sequential))?\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)) names.add(m[2]);
  for (const m of text.matchAll(/^[ \t]*(?:async\s+)?def\s+(test\w*)\s*\(/gm)) names.add(m[1]);
  for (const m of text.matchAll(/\bfunc\s+(Test\w*)\s*\(/g)) names.add(m[1]);
  for (const m of text.matchAll(/^[ \t]*it\s+['"]([^'"]+)['"]/gm)) names.add(m[1]);
  for (const m of text.matchAll(/\bfunction\s+(test\w+)\s*\(/g)) names.add(m[1]);
  return [...names].map((name) => name.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

// Mirrors spec-check.mjs: an empty test body.
export const EMPTY_BODY =
  /\b(?:test|it)\s*\(\s*(?:['"`][^'"`]*['"`]|\w+)\s*,\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{\s*\}\s*\)|\b(?:test|it)\s*\([^)]*\bfunction\s*\([^)]*\)\s*\{\s*\}\s*\)|^[ \t]*def\s+test_\w+\s*\([^)]*\):[ \t]*\r?\n([ \t]+)(?:pass|\.\.\.)[ \t]*(?:\r?\n(?![ \t]+\S)|$)|#\[test\]\s*(?:async\s+)?fn\s+\w+\s*\([^)]*\)\s*\{\s*\}|@Test\s*(?:public\s+)?(?:void|fun)\s+\w+\s*\([^)]*\)\s*\{\s*\}|public\s+function\s+test\w+\s*\([^)]*\)(?:\s*:\s*void)?\s*\{\s*\}|\bit\s+['"][^'"]+['"]\s+do\s+end\b/m;

// A literal on both sides of an equality assertion: expect(true).toBe(true),
// assertEqual(1, 1), assert 1 == 1.
//
// This used to be one regex per call style, and every style it did not name was a
// hole: `assert.equal(1, 1)` — the exact idiom this repository's own tests use —
// passed, because the pattern matched `assert(...)` and never `assert.<method>(`.
// The check is now structural: read the argument list, and call it vacuous when
// every argument is a literal, or when it compares a name against itself. That
// covers node:assert, chai, assert.* and expect().<matcher> in one rule.
const LITERAL_ONLY = /^(?:true|false|null|undefined|-?\d+(?:\.\d+)?|['"`][^'"`]*['"`])$/;

/** The text between the parenthesis at openIndex and its match, quote-aware. */
function balancedArguments(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const character = text[i];
    if (quote) {
      if (character === '\\') i += 1;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      continue;
    }
    if (character === '(') depth += 1;
    else if (character === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return null;
}

/** Split an argument list on top-level commas, ignoring commas inside literals. */
function splitArguments(argumentText) {
  const args = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < argumentText.length; i += 1) {
    const character = argumentText[i];
    if (quote) {
      current += character;
      if (character === '\\') {
        current += argumentText[i + 1] ?? '';
        i += 1;
      } else if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      current += character;
      continue;
    }
    if ('([{'.includes(character)) depth += 1;
    if (')]}'.includes(character)) depth -= 1;
    if (character === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  if (current.trim() !== '') args.push(current.trim());
  return args;
}

const ASSERTION_CALL =
  /\b(?:assert(?:\.(?:ok|equal|strictEqual|deepEqual|deepStrictEqual|notEqual|notStrictEqual|isTrue|isFalse|isOk))?|assertEqual|assertStrictEqual|assertDeepEqual)\s*\(/g;
const EXPECT_CALL = /\bexpect\s*\(/g;
const MATCHER_CALL = /\.\s*(?:toBe|toEqual|toStrictEqual|toMatch|toBeDefined|toBeTruthy)\s*\(/;

/**
 * Assertions that cannot fail, with a snippet naming the call.
 *
 * Heuristic, and labelled as one: a literal argument is a strong signal, not a
 * proof, and an assertion built from a constant is a defect in the test rather
 * than in the product.
 */
export function vacuousAssertions(source, filePath = '', { fullSource = null } = {}) {
  const masked = stripCommentsAndMaskStrings(source, filePath);
  const definedSource = fullSource !== null ? stripCommentsAndMaskStrings(fullSource, filePath) : masked;
  const found = [];
  for (const match of masked.matchAll(ASSERTION_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const args = splitArguments(balancedArguments(masked, openIndex) ?? '');
    if (args.length === 0) continue;
    const allLiteral = args.every((argument) => LITERAL_ONLY.test(argument));
    const selfCompare = args.length === 2 && args[0] === args[1] && /^[\w.$]+$/.test(args[0]);
    if (allLiteral || selfCompare) found.push(match[0].replace(/\s*\($/, '') + `(${args.join(', ')})`);
  }
  for (const match of masked.matchAll(EXPECT_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const received = splitArguments(balancedArguments(masked, openIndex) ?? '');
    const afterIndex = openIndex + (balancedArguments(masked, openIndex) ?? '').length + 2;
    const tail = masked.slice(afterIndex, afterIndex + 120);
    const matcher = MATCHER_CALL.exec(tail);
    if (!matcher) continue;
    const matcherArgs = splitArguments(balancedArguments(tail, matcher.index + matcher[0].length - 1) ?? '');
    if (received.length !== 1) continue;
    const bothLiteral = LITERAL_ONLY.test(received[0]) && matcherArgs.length > 0 && matcherArgs.every((argument) => LITERAL_ONLY.test(argument));
    const singleLiteralTruthy =
      matcherArgs.length === 0 &&
      (LITERAL_ONLY.test(received[0]) || /^\[\s*\]$|^\{\s*\}$/.test(received[0])) &&
      /\.(?:toBeTruthy|toBeFalsy|toBeDefined|toBeNull|toBeUndefined|toBeTrue|toBeFalse)\s*\($/.test(matcher[0]);
    const selfCompare = matcherArgs.length === 1 && matcherArgs[0] === received[0] && /^[\w.$]+$/.test(received[0]);
    if (bothLiteral || singleLiteralTruthy || selfCompare) found.push(`expect(${received[0]})${matcher[0].trim()}(${matcherArgs.join(', ')})`);
  }
  // Python literal & reflexive assertions: `assert True`, `assert 1 == 1`, `assert x == x`
  for (const match of masked.matchAll(/^[ \t]*assert\s+(True|False|-?\d+\s*(?:==|!=)\s*-?\d+|['"][^'"]*['"]\s*==\s*['"][^'"]*['"]|([A-Za-z_][\w.]*)\s*==\s*\2)[ \t]*$/gm)) {
    found.push(`assert ${match[1].trim()}`);
  }
  // Python assertions that cannot fail: identical sides (`assert f(2) == f(2)`),
  // an inline lambda (`assert (lambda: True)()`), or a bare imported or defined
  // name, which is always truthy (`assert journey`).
  const pyDefined = new Set();
  for (const m of definedSource.matchAll(/^[ \t]*(?:from\s+[\w.]+\s+import\s+(?:\(([\w \t\n,]+)\)|([\w \t,]+))|import\s+([\w. \t,]+)|(?:async\s+)?def\s+(\w+)|class\s+(\w+))/gm)) {
    for (const part of (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) pyDefined.add(m[3] !== undefined ? name.split('.')[0] : name);
    }
  }
  for (const match of masked.matchAll(/^[ \t]*assert\s+(.+?)[ \t]*$/gm)) {
    const expr = match[1].trim();
    const sides = /^(.+?)\s*(?:==|!=|\bis\b)\s*(.+)$/.exec(expr);
    if ((sides && sides[1].trim() === sides[2].trim()) || /^\(?\s*lambda\b/.test(expr) || (/^[A-Za-z_]\w*$/.test(expr) && pyDefined.has(expr))) {
      found.push(`assert ${expr}`);
    }
  }
  // Go literal & reflexive guards: `if false { t.Fatal(...) }`, `if 1 != 1 { t.Fatal(...) }`, `if x != x { t.Fatal(...) }`
  for (const match of masked.matchAll(/\bif\s+(false|true|-?\d+\s*(?:==|!=)\s*-?\d+|([A-Za-z_][\w.]*)\s*(?:==|!=)\s*\2)\s*\{[^}]{0,120}\bt\.(?:Fatal|Fatalf|Error|Errorf|Fail|FailNow)\s*\(/g)) {
    found.push(`if ${match[1].trim()} { t.Fatal(...) }`);
  }
  // Swallowed assertion in empty catch: `try { ...expect/assert... } catch [(e)] {}`
  for (const match of masked.matchAll(/\btry\s*\{[^{}]{0,240}\b(?:assert|expect)\b[^{}]{0,240}\}\s*catch(?:\s*\([^)]*\))?\s*\{\s*\}/g)) {
    found.push('try { assert/expect } catch {}');
    if (match) break;
  }
  // Rust literal macros: `assert!(true)`, `assert_eq!(1, 1)`
  for (const match of masked.matchAll(/\b(assert!\s*\(\s*true\s*\)|assert_eq!\s*\(\s*(-?\d+|true|false|"[^"]*")\s*,\s*\2\s*\))/g)) {
    found.push(match[1].replace(/\s+/g, ' '));
  }
  // JVM / PHP / C# literal assertions: `assertTrue(true)`, `assertFalse(false)`, `assertEquals(1, 1)`, `$this->assertTrue(true)`, `Assert.False(false)`
  for (const match of masked.matchAll(/(?:\$this->|\bAssert\.)?\b(assertTrue|assertFalse|assertSame|assertEquals|True|False|Equal)\s*\(\s*(true|false|-?\d+|['"][^'"]*['"])(?:\s*,\s*\2)?\s*\)/g)) {
    const call = match[0].trim();
    if (/(?:assertTrue|True)\s*\(\s*true\s*\)$/.test(call) || /(?:assertFalse|False)\s*\(\s*false\s*\)$/.test(call) || /,\s*(?:true|false|-?\d+|['"][^'"]*['"])\s*\)$/.test(call)) found.push(call);
  }
  // Ruby RSpec literal assertions: `expect(true).to eq(true)`, `expect(true).to be(true)`, `expect(1).to eq(1)`
  for (const match of masked.matchAll(/\bexpect\s*\(\s*(true|false|nil|-?\d+|['"][^'"]*['"])\s*\)\.to\s+(?:eq|eql|be)\s*\(?\s*\1\s*\)?/g)) {
    found.push(match[0].trim());
  }
  return [...new Set(found)];
}
