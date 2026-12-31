import type { CardRow, ScanRow } from "../../offline/vtes";

/** Les champs d'une carte à valider ; l'extension est nulle tant que la carte n'est pas connue. */
export interface ScanDraft {
  card: CardRow | null;
  languageCode: string;
  cardSetId: number | null;
}

/** Langue proposée quand la lecture n'en dit rien, celle du formulaire d'ajout. */
const DEFAULT_LANGUAGE = "FR";

/** La carte choisie avec l'extension lue si elle lui appartient, sinon sa dernière version. */
export function draftFor(card: CardRow, row: ScanRow, languages: readonly string[]): ScanDraft {
  const read = row.reading;
  const proposed = read?.cardIds[0] === card.id ? read.cardSetId : null;
  const language = read?.languageCode;
  return {
    card,
    languageCode: language && languages.includes(language) ? language : DEFAULT_LANGUAGE,
    cardSetId: proposed !== null && card.cardSetIds.includes(proposed) ? proposed : card.latestCardSetId,
  };
}

/**
 * Sur combien de points la réponse s'écarte de la proposition affichée : la carte,
 * la langue, l'extension. Une carte non reconnue ne proposait rien : trois.
 */
export function differencesOf(proposed: ScanDraft | null, chosen: ScanDraft): number {
  if (!proposed) return 3;
  return [
    proposed.card?.id !== chosen.card?.id,
    proposed.languageCode !== chosen.languageCode,
    proposed.cardSetId !== chosen.cardSetId,
  ].filter(Boolean).length;
}

/** Ce que la lecture laisse incertain, à vérifier avant de valider. */
export function doubtsOf(row: ScanRow, card: CardRow, languages: readonly string[]): string[] {
  const language = row.reading?.languageCode;
  return [
    ...(row.reading?.setSure || card.cardSetIds.length === 1 ? [] : ["extension"]),
    ...(language && languages.includes(language) ? [] : ["langue"]),
  ];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Jours pleins ou entamés avant la suppression de la photo. */
export function daysLeft(takenAt: number, retentionMs: number, now: number): number {
  return Math.max(0, Math.ceil((takenAt + retentionMs - now) / DAY_MS));
}
