import { strToU8, zipSync } from "fflate";
import packsJson from "../../kit/spec-designer/packs.json";
import exampleRaw from "../../kit/spec-designer/examples/dog-grooming.spec.json?raw";
import * as engine from "../../kit/spec-designer/tools/engine.mjs";

// The site ships the very files it displays, so they cannot drift apart.
const raw = import.meta.glob("../../kit/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
  exhaustive: true,
}) as Record<string, string>;

export const kitFiles: Record<string, string> = Object.fromEntries(
  Object.entries(raw)
    .map(([path, text]) => [path.replace("../../kit/", ""), text] as const)
    .sort(([a], [b]) => a.localeCompare(b)),
);

export const packs = packsJson as unknown as engine.Packs;
export const exampleSpec = exampleRaw;
export const singleFile = kitFiles["spec-designer/SPEC-DESIGNER.md"];
export { engine };

export function download(name: string, data: Uint8Array | string) {
  const blob = new Blob([data as BlobPart]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadZip(name: string, files: Record<string, string>) {
  download(name, zipSync(Object.fromEntries(Object.entries(files).map(([p, t]) => [p, strToU8(t)]))));
}
