// Menyalin build WASM Stockfish (preferensi: varian "lite-single",
// tidak butuh header COOP/COEP) dari node_modules ke public/engine/
// agar bisa dijalankan sebagai Web Worker di browser.
import { cpSync, mkdirSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "node_modules", "stockfish");
const outDir = join(root, "public", "engine");

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walkJs(p, out);
    else if (entry.endsWith(".js")) out.push(p);
  }
  return out;
}

if (!existsSync(srcDir)) {
  console.warn("[copy-engine] node_modules/stockfish tidak ditemukan, lewati.");
  process.exit(0);
}

const candidates = walkJs(srcDir).filter(
  (p) => /-single\.js$/.test(p) && !p.includes("worker")
);
// Hanya build "single" yang berjalan tanpa SharedArrayBuffer / header khusus.
candidates.sort(
  (a, b) => Number(b.includes("lite-single")) - Number(a.includes("lite-single"))
);

const jsFile = candidates[0];
if (!jsFile) {
  console.warn("[copy-engine] loader Stockfish single-thread tidak ditemukan.");
  process.exit(0);
}
const wasmFile = jsFile.replace(/\.js$/, ".wasm");
if (!existsSync(wasmFile)) {
  console.warn(`[copy-engine] pasangan .wasm tidak ditemukan: ${wasmFile}`);
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
// Kedua file diganti nama dengan basename yang sama agar loader
// Emscripten menemukan file .wasm-nya.
cpSync(jsFile, join(outDir, "stockfish.js"));
cpSync(wasmFile, join(outDir, "stockfish.wasm"));
console.log(`[copy-engine] OK: ${jsFile} -> public/engine/stockfish.{js,wasm}`);
