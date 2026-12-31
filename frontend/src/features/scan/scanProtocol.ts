import { buildCardIndex } from "gurchon-card-scan";
import type { CardIndex, OcrEngine } from "gurchon-card-scan";
import type { ScanReading } from "../../offline/vtes";
import { createOcrEngine } from "./ocrEngine";
import { recognize } from "./recognize";
import { withTranslatedTexts, type AppScanCard, type TranslatedTexts } from "./scanCatalog";

export type ScanRequest =
  | { id: number; type: "init"; cards: AppScanCard[]; base: string }
  | { id: number; type: "read"; photo: Blob };

export interface ReadOutcome {
  reading: ScanReading | null;
  preview: Blob | null;
}

export type ScanResponse = { id: number; ok: true; value: ReadOutcome | null } | { id: number; ok: false };

async function translatedTexts(base: string): Promise<TranslatedTexts> {
  const response = await fetch(`${base}/translated-texts.json`);
  if (!response.ok) throw new Error(`Textes traduits : HTTP ${response.status}`);
  return (await response.json()) as TranslatedTexts;
}

/** Ce que fait le worker de chaque message : préparer le moteur et l'index, puis lire. */
export function createScanHandler(): (request: ScanRequest) => Promise<ScanResponse> {
  let ready: { engine: OcrEngine; index: CardIndex } | null = null;
  const handle = async (request: ScanRequest): Promise<ReadOutcome | null> => {
    if (request.type === "init") {
      const [engine, texts] = await Promise.all([createOcrEngine(request.base), translatedTexts(request.base)]);
      ready = { engine, index: buildCardIndex(withTranslatedTexts(request.cards, texts)) };
      return null;
    }
    if (!ready) throw new Error("Lecture demandée avant la préparation du moteur.");
    return recognize(request.photo, ready.engine, ready.index);
  };
  return async (request) => {
    try {
      return { id: request.id, ok: true, value: await handle(request) };
    } catch {
      return { id: request.id, ok: false };
    }
  };
}
