import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { Sheet, SheetFooter, SheetHeader } from "../../components/Sheet";
import { useGuardedAction } from "../../components/useGuardedAction";
import { cardLabel, cardSetLabelById } from "../../labels";
import { useLiveQuery } from "../../offline/react";
import { useVtesOffline, type CardRow } from "../../offline/vtes";
import { CardPicker } from "../catalog/CardPicker";
import { useCardSetOptions } from "../stock/useCardSetOptions";
import { useLanguageOptions } from "../stock/useLanguageOptions";
import { CONDITIONS, NOTE_MAX, type StudyLabel } from "./studyModel";

/** Une photo neuve n'a pas de carte ; le reste a une valeur de départ. */
export type StudyLabelDraft = Omit<StudyLabel, "card_id"> & { card_id: number | null };

const EMPTY: StudyLabelDraft = { card_id: null, card_set_id: null, language_code: null, conditions: [], note: "" };

/** Dire ce que montre une photo de l'étude : carte, extension, langue, conditions de prise. */
export function StudyLabelSheet({
  title,
  photo,
  initial = EMPTY,
  onSave,
  onClose,
}: {
  title: string;
  photo: ReactNode;
  initial?: StudyLabelDraft;
  onSave: (label: StudyLabel) => Promise<unknown>;
  onClose: () => void;
}) {
  const id = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { db } = useVtesOffline();
  const languages = useLanguageOptions();
  const cardSets = useCardSetOptions();
  const action = useGuardedAction();
  const [label, setLabel] = useState(initial);
  const [invalid, setInvalid] = useState<string | null>(null);
  const cardId = label.card_id;
  const card = useLiveQuery(
    useCallback(async () => (cardId === null ? undefined : db.cards.get(cardId)), [db, cardId]),
  );

  const change = (changes: Partial<StudyLabelDraft>) => setLabel((current) => ({ ...current, ...changes }));
  const pick = (next: CardRow) => {
    setInvalid(null);
    // Une carte d'une seule extension la donne ; sinon elle reste à choisir.
    change({ card_id: next.id, card_set_id: next.cardSetIds.length === 1 ? next.cardSetIds[0] : null });
  };

  const save = async () => {
    const { card_id, ...rest } = label;
    if (card_id === null) return setInvalid("Choisissez une carte.");
    if (await action.run(() => onSave({ ...rest, card_id }))) onClose();
  };

  return (
    <Sheet
      titleId={`${id}-title`}
      titleRef={titleRef}
      onClose={onClose}
      onPrimaryAction={() => void save()}
      data-testid="study-label"
    >
      <SheetHeader title={title} titleId={`${id}-title`} titleRef={titleRef} onClose={onClose} />
      <form
        className="sheet-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {photo}
        <CardPicker onSelect={pick} />
        <p className="chosen-row" data-testid="study-card">
          {card ? `Carte : ${cardLabel(card)}` : "Aucune carte choisie"}
        </p>
        <div className="field">
          <label htmlFor={`${id}-set`}>Extension</label>
          <select
            id={`${id}-set`}
            className="underline-field"
            value={label.card_set_id ?? ""}
            onChange={(event) => change({ card_set_id: event.target.value ? Number(event.target.value) : null })}
            data-testid="study-set"
          >
            <option value="">Je ne sais pas</option>
            {card?.cardSetIds.map((setId) => (
              <option key={setId} value={setId}>
                {cardSetLabelById(setId, cardSets.byId)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-language`}>Langue</label>
          <select
            id={`${id}-language`}
            className="underline-field"
            value={label.language_code ?? ""}
            onChange={(event) => change({ language_code: event.target.value || null })}
            data-testid="study-language"
          >
            <option value="">Je ne sais pas</option>
            {languages.map(({ code, label: name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="study-conditions">
          <legend>Conditions de la prise</legend>
          {CONDITIONS.map(({ code, label: name }) => (
            <label key={code} className="chip">
              <input
                type="checkbox"
                checked={label.conditions.includes(code)}
                onChange={(event) =>
                  change({
                    conditions: event.target.checked
                      ? [...label.conditions, code]
                      : label.conditions.filter((other) => other !== code),
                  })
                }
              />
              {name}
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor={`${id}-note`}>Note</label>
          <input
            id={`${id}-note`}
            className="underline-field"
            maxLength={NOTE_MAX}
            value={label.note}
            onChange={(event) => change({ note: event.target.value })}
          />
        </div>
        {(invalid ?? action.error) && (
          <p className="error-text" role="alert" data-testid="study-label-error">
            {invalid ?? action.error}
          </p>
        )}
        <SheetFooter
          onCancel={onClose}
          primaryLabel="Enregistrer"
          primaryDisabled={action.pending}
          primaryTestId="study-label-save"
        />
      </form>
    </Sheet>
  );
}
