declare module "*engine.mjs" {
  export interface Flag {
    key: string;
    title: string;
    level: string;
    question: string;
    cues: string;
    requirements: { id: string; title: string }[];
  }
  export interface Packs {
    flags: Flag[];
    disciplines: { key: string; title: string; decide: string; principle: string }[];
  }
  export interface Spec {
    version: number;
    project: { name: string; idea: string; level: string };
    approval: null | { by: string; date: string };
    tasks: { id: string; status: string }[];
    [key: string]: unknown;
  }
  export function suggestFlags(idea: string, packs: Packs): { key: string; suggestion: "likely" | "ask"; evidence: string | null }[];
  export function validateSpec(spec: unknown, packs: Packs): { errors: string[]; warnings: string[] };
  export function approve(spec: Spec, by: string, date: string): Spec;
  export function renderPacket(spec: Spec, packs: Packs): Record<string, string>;
}
