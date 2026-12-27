import { useMemo, useState } from "react";
import { download, downloadZip, engine, exampleSpec, kitFiles, packs } from "../kit";
import { Button, CopyButton, PageTitle, card, input } from "../ui";

/** Accepts a whole chat reply: takes the outermost JSON object. */
function parse(text: string): { spec?: engine.Spec; problem?: string } {
  if (!text.trim()) return {};
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  try {
    return { spec: JSON.parse(text.slice(start, end + 1)) as engine.Spec };
  } catch (e) {
    return { problem: `This is not complete JSON (${(e as Error).message}). Ask your AI to send the whole spec.json again in one code block.` };
  }
}

export default function Check({ text, setText }: { text: string; setText: (t: string) => void }) {
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [open, setOpen] = useState("specs/OWNER-SUMMARY.md");

  const { spec, problem } = useMemo(() => parse(text), [text]);
  const result = useMemo(() => (spec ? engine.validateSpec(spec, packs) : null), [spec]);
  const files = useMemo(() => (spec && result && !result.errors.length ? engine.renderPacket(spec, packs) : null), [spec, result]);

  const fixRequest = result?.errors.length
    ? `The checker found these problems in spec.json. Fix every one without removing or rewording safety requirements, then send the whole file again. Ask me if you need a fact; do not invent it.\n\n${result.errors.map((e) => `- ${e}`).join("\n")}`
    : "";

  const sign = () => {
    if (!spec) return;
    const approved = engine.approve(spec, name.trim(), new Date().toISOString().slice(0, 10));
    setText(JSON.stringify(approved, null, 2));
    setAgreed(false);
  };

  const packet = () => {
    if (!files) return;
    const tools = Object.fromEntries(Object.entries(kitFiles).filter(([p]) => p.startsWith("spec-designer/") || p.startsWith(".github/")));
    downloadZip("my-product-spec.zip", { ...tools, ...files });
  };

  return (
    <>
      <PageTitle kicker="Step 3 · runs in your browser" title="Check it, read it, approve it.">
        Paste the <code className="font-mono text-base">spec.json</code> your AI produced. The same code that runs in CI checks it here.
      </PageTitle>

      <label htmlFor="spec" className="mb-2 block font-semibold">
        spec.json (pasting the whole chat reply is fine if it holds one JSON block)
      </label>
      <textarea id="spec" rows={8} spellCheck={false} className={`${input} font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-3">
        <Button kind="line" onClick={() => setText(exampleSpec)}>
          Load the worked example
        </Button>
        <Button kind="line" disabled={!spec} onClick={() => setText(JSON.stringify({ ...spec, approval: null }, null, 2))}>
          Remove approval
        </Button>
        <Button kind="line" disabled={!text} onClick={() => setText("")}>
          Clear
        </Button>
      </div>

      <div aria-live="polite" className="mt-8 space-y-6">
        {problem && <p className="rounded-xl border-l-4 border-signal bg-white p-4">{problem}</p>}

        {result && (
          <div className={card}>
            <h2 className="font-display text-2xl font-semibold">
              {result.errors.length ? `${result.errors.length} thing(s) to fix` : "The plan is complete and consistent ✓"}
            </h2>
            {result.errors.length > 0 && (
              <>
                <ul className="mt-3 max-h-72 list-disc space-y-1 overflow-auto pl-5 text-sm">
                  {result.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
                <div className="mt-4">
                  <CopyButton text={fixRequest} label="Copy fix request for your AI" />
                </div>
              </>
            )}
            {result.warnings.length > 0 && (
              <>
                <h3 className="mt-5 text-sm font-semibold">Read these (not errors)</h3>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink/70">
                  {result.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </>
            )}
            {!result.errors.length && <p className="mt-3 text-sm text-ink/60">This checks the plan. It cannot tell whether your answers are true or the decisions are good. Read the summary.</p>}
          </div>
        )}

        {files && spec && (
          <>
            <div className={card}>
              <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Documents">
                {Object.keys(files)
                  .filter((p) => p.startsWith("specs/") && p.endsWith(".md"))
                  .map((p) => (
                    <button type="button" key={p} aria-pressed={open === p} onClick={() => setOpen(p)} className={`min-h-11 rounded-lg px-3 font-mono text-xs ${open === p ? "bg-ink text-paper" : "hover:bg-ink/5"}`}>
                      {p.replace("specs/", "")}
                    </button>
                  ))}
              </div>
              <pre tabIndex={0} className="max-h-[28rem] overflow-auto rounded-xl bg-white p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                {files[open] ?? files["specs/OWNER-SUMMARY.md"]}
              </pre>
              <div className="mt-3 flex flex-wrap gap-3">
                <CopyButton kind="line" text={files[open] ?? files["specs/OWNER-SUMMARY.md"]} label="Copy this document" />
              </div>
            </div>

            <div className="rounded-2xl bg-ink p-6 text-paper">
              {spec.approval ? (
                <>
                  <h2 className="font-display text-2xl font-semibold">
                    Approved by {spec.approval.by} on {spec.approval.date}
                  </h2>
                  <p className="mt-1 mb-4 text-paper/70">Unzip into an empty project, open it with your coding agent and say: “Read AGENTS.md and build task T1.”</p>
                  <div className="flex flex-wrap gap-3 [&_button]:border [&_button]:border-paper/40">
                    <Button onClick={packet}>Download project pack (.zip)</Button>
                    <Button onClick={() => download("spec.json", files["specs/spec.json"])}>Download spec.json only</Button>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="font-display text-2xl font-semibold">Your approval</h2>
                  <p className="mt-1 mb-4 text-paper/70">Read OWNER-SUMMARY above first, especially every “no” you gave. Only you should do this.</p>
                  <label htmlFor="by" className="mb-1 block text-sm">
                    Your name
                  </label>
                  <input id="by" className={`${input} max-w-sm text-ink`} value={name} onChange={(e) => setName(e.target.value)} />
                  <label className="my-4 flex items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-1 size-4 accent-signal" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />I read the summary and this is what I want built.
                  </label>
                  <div className="[&_button]:border [&_button]:border-paper/40">
                    <Button disabled={!name.trim() || !agreed} onClick={sign}>
                      Approve
                    </Button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
