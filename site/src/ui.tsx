import { useState, type ReactNode } from "react";

export function Button({
  children,
  onClick,
  kind = "solid",
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  kind?: "solid" | "line";
  disabled?: boolean;
}) {
  const style =
    kind === "solid"
      ? "bg-ink text-paper hover:bg-signal"
      : "border border-ink/25 text-ink hover:border-ink";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-full px-5 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-ink ${style}`}
    >
      {children}
    </button>
  );
}

export function CopyButton({ text, label = "Copy", kind }: { text: string; label?: string; kind?: "solid" | "line" }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      setState(ok ? "done" : "failed");
    }
    setTimeout(() => setState("idle"), 2000);
  };
  return (
    <Button onClick={copy} kind={kind}>
      <span aria-live="polite">{state === "done" ? "Copied ✓" : state === "failed" ? "Copy failed: use download" : label}</span>
    </Button>
  );
}

export function PageTitle({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-10 max-w-3xl">
      <p className="mb-3 font-mono text-xs tracking-widest text-signal uppercase">{kicker}</p>
      <h1 className="font-display text-4xl leading-[1.05] font-semibold text-balance sm:text-5xl">{title}</h1>
      {children && <div className="mt-4 text-lg leading-relaxed text-ink/75">{children}</div>}
    </header>
  );
}

export const card = "rounded-2xl border border-ink/12 bg-white/60 p-5 sm:p-6";
export const input = "w-full rounded-xl border border-ink/20 bg-white px-4 py-3 text-base outline-none focus:border-ink focus:ring-2 focus:ring-signal/40";
