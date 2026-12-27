import { useEffect, useState } from "react";
import Check from "./pages/Check";
import Decisions from "./pages/Decisions";
import Files from "./pages/Files";
import Review from "./pages/Review";
import Start from "./pages/Start";

const TABS = [
  ["start", "Start"],
  ["check", "Check & approve"],
  ["files", "Files"],
  ["review", "Review"],
  ["decisions", "Decisions"],
] as const;
type Tab = (typeof TABS)[number][0];

const fromHash = (): Tab => TABS.find(([id]) => `#${id}` === window.location.hash)?.[0] ?? "start";

export default function App() {
  const [tab, setTab] = useState<Tab>(fromHash);
  const [specText, setSpecText] = useState("");

  useEffect(() => {
    const onHash = () => {
      setTab(fromHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-ink/12 bg-paper/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 px-4 py-2 sm:px-6">
          <a href="#start" className="py-2 font-display text-lg font-semibold">
            Spec Designer<span className="text-signal">.</span>
            <span className="ml-2 font-mono text-xs font-normal text-ink/50">v3</span>
          </a>
          <nav aria-label="Sections" className="-mx-1 flex max-w-full flex-wrap">
            {TABS.map(([id, label]) => (
              <a key={id} href={`#${id}`} aria-current={tab === id ? "page" : undefined} className={`flex min-h-11 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap ${tab === id ? "border-signal" : "border-transparent text-ink/60 hover:text-ink"}`}>
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        {/* Start stays mounted so typed answers survive switching tabs. */}
        <div hidden={tab !== "start"}>
          <Start />
        </div>
        {tab === "check" && <Check text={specText} setText={setSpecText} />}
        {tab === "files" && <Files />}
        {tab === "review" && <Review />}
        {tab === "decisions" && <Decisions />}
      </main>
    </div>
  );
}
