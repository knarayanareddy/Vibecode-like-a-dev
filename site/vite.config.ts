import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { contentSecurityPolicy } from "./csp.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Runs after vite-plugin-singlefile has inlined scripts and styles, so the
// policy can hash the exact content the browser receives.
function contentSecurityPolicyPlugin(): Plugin {
  let outDir = "";
  return {
    name: "spec-designer-content-security-policy",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const file = path.join(outDir, "index.html");
      if (!existsSync(file)) throw new Error(`CSP: built file not found: ${file}`);
      writeFileSync(file, contentSecurityPolicy(readFileSync(file, "utf8")), "utf8");
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile(), contentSecurityPolicyPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
