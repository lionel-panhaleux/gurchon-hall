import { useState } from "react";
import { TrashIcon } from "@phosphor-icons/react";
import { useGuardedAction } from "../../components/useGuardedAction";
import { cardLabel, cardSetLabelById, plural } from "../../labels";
import {
  PHOTO_RETENTION_MS,
  confirmScan,
  useVtesOffline,
  type CardRow,
  type InventoryKey,
  type ScanRow,
} from "../../offline/vtes";
import { useCardSetOptions } from "../stock/useCardSetOptions";
import { useLanguageOptions } from "../stock/useLanguageOptions";
import { ScanPhoto } from "./ScanPhoto";
import { daysLeft, doubtsOf, draftFor } from "./scanDraft";
import { useScanCards } from "./useScanCards";
import { useScansDb } from "./useScans";

/** Une carte scannée : sa photo, ce que l'appareil a lu, et les trois gestes possibles. */
export function ScanItem({
  scan,
  inventory,
  onCorrect,
}: {
  scan: ScanRow;
  inventory: InventoryKey | undefined;
  onCorrect: () => void;
}) {
  const runtime = useVtesOffline();
  const db = useScansDb();
  const card = useScanCards(scan)?.at(0);
  const codes = useLanguageOptions().map((language) => language.code);
  const action = useGuardedAction();
  const [now] = useState(() => Date.now());

  const confirm = (known: CardRow) => {
    const { languageCode, cardSetId } = draftFor(known, scan, codes);
    // Carte sans extension au catalogue : la feuille de correction le dira.
    if (cardSetId === null) return onCorrect();
    void action.run(() =>
      confirmScan(
        runtime,
        db,
        scan.id,
        { cardId: known.id, languageCode, cardSetId, quantity: 1, inventory },
        { outcome: "validated" },
      ),
    );
  };

  return (
    <li className="scan-item" data-testid="scan-item" data-status={scan.status}>
      <ScanPhoto photo={scan.photo} alt="Photo de la carte scannée" className="scan-item__photo" />
      <div className="scan-item__main">
        <Proposal scan={scan} card={card} codes={codes} />
        {scan.photo && (
          <p className="scan-item__meta">
            Photo gardée encore {plural(daysLeft(scan.takenAt, PHOTO_RETENTION_MS, now), "jour")}
          </p>
        )}
        <div className="scan-item__actions">
          {card && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={action.pending}
              onClick={() => confirm(card)}
              data-testid="scan-confirm"
            >
              Valider
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onCorrect} data-testid="scan-correct">
            {card ? "Corriger" : "Choisir la carte"}
          </button>
          <button
            type="button"
            className="btn-danger-text"
            aria-label="Supprimer ce scan"
            disabled={action.pending}
            onClick={() => void action.run(() => db.scans.delete(scan.id))}
            data-testid="scan-delete"
          >
            <TrashIcon size={18} aria-hidden="true" />
          </button>
        </div>
        {action.error && (
          <p className="error-text" role="alert">
            {action.error}
          </p>
        )}
      </div>
    </li>
  );
}

function Proposal({ scan, card, codes }: { scan: ScanRow; card: CardRow | undefined; codes: string[] }) {
  const cardSets = useCardSetOptions();
  if (scan.status === "queued") return <p className="scan-item__name">En attente de lecture…</p>;
  if (!card) return <p className="scan-item__name">Carte non reconnue</p>;
  const { languageCode, cardSetId } = draftFor(card, scan, codes);
  const doubts = doubtsOf(scan, card, codes);
  return (
    <>
      <p className="scan-item__name" data-testid="scan-name">
        {cardLabel(card)}
      </p>
      <p className="scan-item__meta" data-testid="scan-details">
        {languageCode}
        {cardSetId !== null && ` · ${cardSetLabelById(cardSetId, cardSets.byId)}`}
      </p>
      {doubts.length > 0 && (
        <p className="scan-item__doubt" data-testid="scan-doubt">
          À vérifier : {doubts.join(" et ")}
        </p>
      )}
    </>
  );
}
