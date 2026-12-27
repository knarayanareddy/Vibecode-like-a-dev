import { useState } from "react";
import { download, downloadZip, kitFiles } from "../kit";
import { Button, CopyButton, PageTitle, card } from "../ui";

const notes: Record<string, string> = {
  "AGENTS.md": "First thing a coding agent reads.",
  "CLAUDE.md": "Points Claude Code at AGENTS.md.",
  "README.md": "Plain-language instructions.",
  ".github/workflows/spec.yml": "CI. No editing needed; release check on version tags.",
  "spec-designer/SPEC-DESIGNER.md": "The one file for chat and design tools.",
  "spec-designer/START-HERE.md": "The designer's rules and steps.",
  "spec-designer/packs.json": "Risk questions, safety requirements, disciplines.",
  "spec-designer/tools/engine.mjs": "All logic: check, prove, render.",
  "spec-designer/tools/spec.mjs": "Command line around the engine.",
  "spec-designer/tools/selftest.mjs": "Self-test for the checker, protocol and real end-to-end runs.",
  "spec-designer/examples/dog-grooming.spec.json": "A complete worked example that passes.",
};

const all: Record<string, string> = kitFiles;

export default function Files() {
  const [path, setPath] = useState("spec-designer/START-HERE.md");
  return (
    <>
      <PageTitle kicker="Complete files" title="Everything, ready to adopt.">
        One download to start a product. What you read below is exactly what is in the zip.
      </PageTitle>

      <div className="mb-8 max-w-md">
        <div className={card}>
          <h2 className="font-display text-xl font-semibold">Starter kit</h2>
          <p className="mt-1 mb-4 text-sm text-ink/70">Unzip into an empty project folder. Includes the hidden .github folder.</p>
          <Button onClick={() => downloadZip("spec-designer-kit.zip", kitFiles)}>Download kit (.zip)</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <nav aria-label="Files" className="max-h-72 overflow-auto lg:max-h-[70vh]">
          {Object.keys(all).map((p) => (
            <button type="button" key={p} aria-current={p === path} onClick={() => setPath(p)} className={`block min-h-11 w-full rounded-lg px-3 py-2 text-left font-mono text-xs break-all ${p === path ? "bg-ink text-paper" : "hover:bg-ink/5"}`}>
              {p}
            </button>
          ))}
        </nav>
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-sm font-medium break-all">{path}</p>
              <p className="text-sm text-ink/60">{notes[path] ?? "A step of the method."}</p>
            </div>
            <div className="flex gap-2">
              <CopyButton kind="line" text={all[path]} />
              <Button kind="line" onClick={() => download(path.split("/").pop()!, all[path])}>
                Download
              </Button>
            </div>
          </div>
          <pre tabIndex={0} key={path} className="max-h-[70vh] overflow-auto rounded-2xl bg-ink p-5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-paper/90">
            {all[path]}
          </pre>
        </div>
      </div>
    </>
  );
}
