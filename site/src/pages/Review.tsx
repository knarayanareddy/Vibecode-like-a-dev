import { engineFindings, kitFindings, strengths, type Finding, type Severity } from "../content/review";
import { PageTitle } from "../ui";

const tone: Record<Severity, string> = {
  Critical: "bg-signal text-white",
  High: "bg-ink text-paper",
  Medium: "bg-amber-200 text-ink",
  Low: "border border-ink/30 text-ink",
};

function List({ items }: { items: Finding[] }) {
  return (
    <ol className="divide-y divide-ink/10 border-y border-ink/15">
      {items.map((f) => (
        <li key={f.id} className="grid gap-3 py-6 md:grid-cols-[7rem_1fr]">
          <div className="flex items-start gap-2 md:flex-col">
            <span className="font-mono text-sm">{f.id}</span>
            <span className={`rounded px-2 py-0.5 text-xs font-semibold ${tone[f.severity]}`}>{f.severity}</span>
          </div>
          <div>
            <h3 className="font-display text-xl font-semibold">{f.title}</h3>
            <p className="mt-2 text-ink/80">
              <strong>Evidence. </strong>
              {f.evidence}
            </p>
            <p className="mt-2 border-l-2 border-signal pl-3 text-ink/80">
              <strong>Fixed in version 3. </strong>
              {f.fix}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function Review() {
  return (
    <>
      <PageTitle kicker="Review of version 2 · commit 6cba493" title="A solid engine behind a front door that did not yet open.">
        Verdict at that commit: the kit/ folder had the right idea, but a non-technical person could not complete the advertised journey with it. The file they were told to attach was missing, and the checks failed when they should pass and passed when they should fail. Version 3 fixes every finding below.
      </PageTitle>
      <p className="mb-10 max-w-3xl text-sm text-ink/65">
        Method at commit 6cba493: cloned the repository, read the kit and the intake path, ran the full test suite on Node 22, and probed both checkers with scripted cases. Not audited line by line: the sandbox, studio, stores, missions and runtime delivery code. No live model was run.
      </p>
      <h2 className="mb-4 font-display text-2xl font-semibold">What to keep</h2>
      <ul className="mb-12 max-w-3xl list-disc space-y-2 pl-5">
        {strengths.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      <h2 className="mb-4 font-display text-2xl font-semibold">The kit (the newcomer's path)</h2>
      <List items={kitFindings} />
      <h2 className="mt-12 mb-4 font-display text-2xl font-semibold">The engine</h2>
      <List items={engineFindings} />
    </>
  );
}
