import { useId, useRef, useState, type FormEvent } from "react";
import { LanguageChips } from "../../components/LanguageChips";
import { Sheet, SheetFooter, SheetHeader } from "../../components/Sheet";
import { Stepper } from "../../components/Stepper";
import { useGuardedAction } from "../../components/useGuardedAction";
import { cardLabel, cardSetLabelById } from "../../labels";
import { confirmScan, isScanSharingOn, useVtesOffline, willContribute, type CardRow, type ScanRow } from "../../offline/vtes";
import { CardPicker } from "../catalog/CardPicker";
import { InventoryField } from "../stock/InventoryField";
import { useCardSetOptions } from "../stock/useCardSetOptions";
import type { InventoryChoice } from "../stock/useInventoryChoice";
import { useLanguageOptions } from "../stock/useLanguageOptions";
import { ContactQuestion } from "./ContactQuestion";
import { ScanPhoto } from "./ScanPhoto";
import { differencesOf, draftFor, type ScanDraft } from "./scanDraft";
import { useScanCards } from "./useScanCards";
import { useScansDb } from "./useScans";

/**
 * Corriger un scan, la photo sous les yeux : carte, langue, extension, nombre.
 * Enregistrer vaut validation, la photo est alors supprimée. Si rien de la lecture
 * n'était juste et que la photo part à l'étude, on demande d'abord s'il faut y
 * joindre le compte.
 */
export function ScanCorrection({
  scan,
  destination,
  onClose,
}: {
  scan: ScanRow;
  destination: InventoryChoice;
  onClose: () => void;
}) {
  const id = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const runtime = useVtesOffline();
  const db = useScansDb();
  const proposed = useScanCards(scan);
  const languages = useLanguageOptions();
  const cardSets = useCardSetOptions();
  const action = useGuardedAction();
  const [edited, setEdited] = useState<ScanDraft | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const codes = languages.map((language) => language.code);
  const first = proposed?.at(0);
  const shown = first ? draftFor(first, scan, codes) : null;
  const draft: ScanDraft = edited ?? shown ?? { card: null, languageCode: "FR", cardSetId: null };
  const { card, cardSetId } = draft;

  const pick = (next: CardRow) => {
    setInvalid(null);
    // La langue déjà choisie reste ; l'extension dépend de la carte.
    const fresh = draftFor(next, scan, codes);
    setEdited({ ...fresh, languageCode: edited?.languageCode ?? fresh.languageCode });
  };

  const differences = differencesOf(shown, draft);
  const outcome = differences === 0 ? "validated" : "corrected";

  const save = async (contact?: boolean) => {
    if (!card || cardSetId === null) return setInvalid("Choisissez une carte.");
    if (!Number.isInteger(quantity) || quantity < 1) return setInvalid("Indiquez au moins un exemplaire.");
    setInvalid(null);
    if (contact === undefined && differences === 3 && willContribute(scan, outcome, isScanSharingOn(db.name))) {
      return setAsking(true);
    }
    setAsking(false);
    const choice = { cardId: card.id, languageCode: draft.languageCode, cardSetId, quantity, inventory: destination.arg };
    const done = await action.run(() => confirmScan(runtime, db, scan.id, choice, { outcome, contact }));
    if (done) onClose();
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };

  return (
    <Sheet
      titleId={`${id}-title`}
      titleRef={titleRef}
      onClose={onClose}
      onPrimaryAction={() => void save()}
      variant="pushed"
      data-testid="scan-correction"
    >
      <SheetHeader title="Corriger la carte" titleId={`${id}-title`} titleRef={titleRef} onClose={onClose} />
      <form className="sheet-form" onSubmit={onSubmit} noValidate>
        <ScanPhoto photo={scan.photo} alt="Photo de la carte scannée" className="scan-correction__photo" />

        {proposed !== undefined && proposed.length > 0 && (
          <fieldset className="language-chips" data-testid="scan-candidates">
            <legend>Cartes proposées</legend>
            <div className="language-chips__row">
              {proposed.map((candidate) => (
                <label key={candidate.id} className="chip">
                  <input
                    type="radio"
                    name={`${id}-card`}
                    checked={card?.id === candidate.id}
                    onChange={() => pick(candidate)}
                  />
                  {cardLabel(candidate)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <CardPicker onSelect={pick} />
        <p className="chosen-row" data-testid="scan-chosen">
          {card ? `Carte : ${cardLabel(card)}` : "Aucune carte choisie"}
        </p>

        <div className="field">
          <LanguageChips
            legend="Langue"
            value={draft.languageCode}
            onChange={(languageCode) => setEdited({ ...draft, languageCode })}
            options={languages}
          />
        </div>

        {card && (
          <div className="field">
            <label htmlFor={`${id}-set`}>Extension</label>
            <select
              id={`${id}-set`}
              className="underline-field"
              value={cardSetId ?? undefined}
              onChange={(event) => setEdited({ ...draft, cardSetId: Number(event.target.value) })}
              data-testid="scan-card-set"
            >
              {card.cardSetIds.map((setId) => (
                <option key={setId} value={setId}>
                  {cardSetLabelById(setId, cardSets.byId)}
                </option>
              ))}
            </select>
          </div>
        )}

        <Stepper label="Exemplaires" value={quantity} onChange={setQuantity} min={1} />
        <InventoryField choice={destination} testId="scan-correction-inventory" />

        {(invalid ?? action.error) && (
          <p className="error-text" role="alert" data-testid="scan-correction-error">
            {invalid ?? action.error}
          </p>
        )}
        <SheetFooter
          onCancel={onClose}
          primaryLabel="Ajouter à la collection"
          primaryDisabled={action.pending}
          primaryTestId="scan-correction-save"
        />
      </form>
      {asking && <ContactQuestion onAnswer={(contact) => void save(contact)} onClose={() => setAsking(false)} />}
    </Sheet>
  );
}
