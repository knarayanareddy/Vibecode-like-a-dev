import { groups, limits, principles } from "../content/decisions";
import { packs } from "../kit";
import { PageTitle, card } from "../ui";

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });

export default function Decisions() {
  let n = 0;
  return (
    <>
      <PageTitle kicker="Every decision, explained" title="Why it is built this way.">
        Each entry gives the decision, the reason, what was rejected and what it costs you. The costs are real; change any decision whose trade you dislike.
      </PageTitle>

      <nav aria-label="On this page" className="mb-12 flex flex-wrap gap-2">
        {[...groups.map((g) => [g.id, g.title]), ["principles", "Principle map"], ["disciplines", "The disciplines"], ["limits", "Limits"]].map(([id, title]) => (
          <button type="button" key={id} onClick={() => jump(id)} className="min-h-11 rounded-full border border-ink/20 px-4 text-sm hover:border-ink">
            {title}
          </button>
        ))}
      </nav>

      {groups.map((g) => (
        <section key={g.id} id={g.id} className="mb-14 scroll-mt-24">
          <h2 className="font-display text-3xl font-semibold">{g.title}</h2>
          <p className="mt-1 mb-6 text-ink/65">{g.intro}</p>
          <div className="space-y-4">
            {g.items.map((d) => {
              n += 1;
              return (
                <article key={d.title} className={card}>
                  <h3 className="font-display text-xl font-semibold">
                    <span className="mr-3 font-mono text-sm text-signal">{String(n).padStart(2, "0")}</span>
                    {d.title}
                  </h3>
                  <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-[7rem_1fr]">
                    {(
                      [
                        ["Decision", d.decision],
                        ["Why", d.why],
                        ["Rejected", d.rejected],
                        ["Cost", d.cost],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="pt-0.5 font-mono text-xs tracking-wide text-ink/55 uppercase">{k}</dt>
                        <dd className="leading-relaxed">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      <section id="principles" className="mb-14 scroll-mt-24">
        <h2 className="font-display text-3xl font-semibold">Principle map</h2>
        <p className="mt-1 mb-4 max-w-2xl text-ink/65">Who actually holds each principle. “Code” fails the check. “Model” is asked for and unjudged. “Person” cannot be automated.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-ink">
                <th className="py-2 pr-4">Principle</th>
                <th className="py-2 pr-4">How</th>
                <th className="py-2">Held by</th>
              </tr>
            </thead>
            <tbody>
              {principles.map(([p, how, who]) => (
                <tr key={p} className="border-b border-ink/10">
                  <td className="py-3 pr-4 font-medium">{p}</td>
                  <td className="py-3 pr-4">{how}</td>
                  <td className="py-3">
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${who === "Code" ? "bg-ink text-paper" : who === "Model" ? "bg-amber-200" : "bg-signal text-white"}`}>{who}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="disciplines" className="mb-14 scroll-mt-24">
        <h2 className="mb-4 font-display text-3xl font-semibold">The {packs.disciplines.length} disciplines</h2>
        <dl className="grid gap-x-8 sm:grid-cols-2">
          {packs.disciplines.map((d) => (
            <div key={d.key} className="border-t border-ink/15 py-3">
              <dt className="font-semibold">{d.title}</dt>
              <dd className="text-sm">{d.decide}.</dd>
              <dd className="mt-1 text-sm text-ink/60 italic">{d.principle}.</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="limits" className="scroll-mt-24 rounded-2xl border-2 border-signal p-6">
        <h2 className="font-display text-2xl font-semibold">What is not proven</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5">
          {limits.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
