import type { ScanCard } from "gurchon-card-scan";
import type { CardSetRow, SearchCatalog } from "../../offline/vtes";

/** Une carte du catalogue de scan, avec l'identifiant VEKN qui la relie à ses textes traduits. */
export interface AppScanCard extends ScanCard {
  veknId: number;
}

/** Textes traduits par identifiant VEKN, puis par langue (`card-scan/data/translated-texts.json`). */
export type TranslatedTexts = Record<string, Record<string, string>>;

/**
 * Le catalogue du miroir local dans le format de gurchon-card-scan. Le code
 * d'extension y est l'identifiant de l'application, pour que la proposition se
 * relise sans table de correspondance. Les textes traduits s'ajoutent dans le
 * worker (`withTranslatedTexts`) : le miroir ne garde que le texte anglais.
 */
export function scanCardsFrom(
  catalog: Pick<SearchCatalog, "cards">,
  sets: ReadonlyMap<number, CardSetRow>,
): AppScanCard[] {
  return catalog.cards.map(({ card, details }): AppScanCard => ({
    id: card.id,
    veknId: card.veknId,
    name: card.name,
    kind: card.category,
    group: card.groupCode,
    advanced: card.advanced,
    translatedNames: Object.fromEntries(
      (details?.translatedNames ?? []).map(({ languageCode, name }) => [languageCode.toLowerCase(), name]),
    ),
    texts: details?.cardText ? { en: details.cardText } : {},
    printings: card.cardSetIds.map((id) => {
      const set = sets.get(id);
      return {
        setCode: String(id),
        setName: set?.fullName ?? "",
        company: set?.company ?? "",
        dates: set?.releaseDate ? [set.releaseDate] : [],
      };
    }),
  }));
}

export function withTranslatedTexts(
  cards: AppScanCard[],
  texts: TranslatedTexts,
): AppScanCard[] {
  return cards.map((card) => ({ ...card, texts: { ...card.texts, ...texts[String(card.veknId)] } }));
}
