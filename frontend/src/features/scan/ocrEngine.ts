import { createWorker, OEM } from "tesseract.js";
import type { OcrEngine } from "gurchon-card-scan";

/**
 * Tesseract.js, avec tous ses fichiers servis par l'application (`base`, voir
 * `ocrAssets.ts` à la racine du front) : aucun appel à son CDN. Le service worker
 * garde ces fichiers à la première lecture, d'où `cacheMethod: "none"`, qui évite
 * une seconde copie dans IndexedDB.
 */
export async function createOcrEngine(base: string): Promise<OcrEngine> {
  const worker = await createWorker(["eng", "fra"], OEM.LSTM_ONLY, {
    workerPath: `${base}/worker.min.js`,
    workerBlobURL: false,
    corePath: base,
    langPath: base,
    cacheMethod: "none",
  });
  return {
    async recognize(image) {
      const { data } = await worker.recognize(new Blob([image as Uint8Array<ArrayBuffer>]));
      return data.text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "")
        .map((text) => ({ text, confidence: null }));
    },
    async terminate() {
      await worker.terminate();
    },
  };
}
