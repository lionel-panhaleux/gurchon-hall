import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * Les fichiers de la lecture des cartes (Lot 22, bêta), servis par l'application
 * sous `assets/ocr/<empreinte>/` : le worker de Tesseract.js, son moteur (une
 * variante par processeur, l'appareil n'en charge qu'une), ses modèles anglais et
 * français, et les textes traduits des cartes.
 *
 * L'empreinte change avec leur contenu, si bien que le cache du service worker
 * peut les garder sans jamais les revérifier. Ils restent hors du precache : une
 * dizaine de mégaoctets que seuls les utilisateurs du scan téléchargent.
 */
const require = createRequire(import.meta.url);
const inPackage = (name: string, file: string) => path.join(path.dirname(require.resolve(`${name}/package.json`)), file);

const FILES: Record<string, string> = {
  "worker.min.js": inPackage("tesseract.js", "dist/worker.min.js"),
  "tesseract-core-lstm.wasm.js": inPackage("tesseract.js-core", "tesseract-core-lstm.wasm.js"),
  "tesseract-core-simd-lstm.wasm.js": inPackage("tesseract.js-core", "tesseract-core-simd-lstm.wasm.js"),
  "tesseract-core-relaxedsimd-lstm.wasm.js": inPackage("tesseract.js-core", "tesseract-core-relaxedsimd-lstm.wasm.js"),
  "eng.traineddata.gz": inPackage("@tesseract.js-data/eng", "4.0.0_best_int/eng.traineddata.gz"),
  "fra.traineddata.gz": inPackage("@tesseract.js-data/fra", "4.0.0_best_int/fra.traineddata.gz"),
  "translated-texts.json": path.join(import.meta.dirname, "../card-scan/data/translated-texts.json"),
};

const TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".json": "application/json",
  ".gz": "application/octet-stream",
};

/** Dossier des fichiers dans `dist/`, sans l'empreinte. */
export const OCR_DIR = "assets/ocr";

export function ocrAssets(): Plugin {
  const contents = Object.entries(FILES).map(([name, file]) => [name, readFileSync(file)] as const);
  const hash = createHash("sha256");
  for (const [name, body] of contents) hash.update(name).update(body);
  const base = `${OCR_DIR}/${hash.digest("hex").slice(0, 12)}`;
  return {
    name: "gurchon-ocr-assets",
    config: () => ({ define: { __OCR_BASE__: JSON.stringify(`/${base}`) } }),
    generateBundle() {
      for (const [name, source] of contents) this.emitFile({ type: "asset", fileName: `${base}/${name}`, source });
    },
    // `npm run dev` ne passe pas par le bundle.
    configureServer(server) {
      const served = new Map(contents.map(([name, body]) => [`/${base}/${name}`, body]));
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0] ?? "";
        const body = served.get(url);
        if (!body) return next();
        res.setHeader("Content-Type", TYPES[path.extname(url)]);
        res.end(body);
      });
    },
  };
}
