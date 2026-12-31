import type { ScanResult } from "gurchon-card-scan";
import type { ScanReading } from "../../offline/vtes";

/** Ce que l'on garde d'un scan : des identifiants, ou rien si aucune carte ne ressort. */
export function readingOf(result: Pick<ScanResult, "candidates" | "printings" | "languageHint">, ms: number): ScanReading | null {
  if (result.candidates.length === 0) return null;
  const printing = result.printings.at(0);
  return {
    cardIds: result.candidates.map(({ card }) => card.id),
    cardSetId: printing ? Number(printing.printing.setCode) : null,
    setSure: printing !== undefined && printing.reason !== "fallback",
    languageCode: result.languageHint?.toUpperCase() ?? null,
    ms: Math.round(ms),
  };
}
