import { useId, useState, type ChangeEvent } from "react";
import { CameraIcon, ImagesIcon } from "@phosphor-icons/react";
import { LoadingState } from "../../components/Loading";
import { Switch } from "../../components/Switch";
import { plural } from "../../labels";
import { addScan, type ScanRow } from "../../offline/vtes";
import { useCatalog } from "../catalog/catalogContext";
import { CatalogPanel } from "../catalog/CatalogPanel";
import { HelpLink } from "../help/HelpLink";
import { InventoryField } from "../stock/InventoryField";
import { useInventoryChoice } from "../stock/useInventoryChoice";
import { BetaTag } from "./BetaTag";
import { importPhoto } from "./camera";
import { ScanCamera } from "./ScanCamera";
import { ScanCorrection } from "./ScanCorrection";
import { ScanItem } from "./ScanItem";
import type { QueueState } from "./scanQueue";
import { useScanQueue, useScans, useScansDb } from "./useScans";
import { useScanSharing } from "./useScanSharing";
import "./scans.css";

/**
 * « Lectures à valider » (Lot 22, bêta) : on scanne en rafale, l'appareil lit les cartes,
 * et chacune attend ici qu'on la valide ou qu'on la corrige. Rien n'entre dans
 * la collection sans ce geste.
 */
export function ScansView() {
  const db = useScansDb();
  const scans = useScans();
  const catalog = useCatalog();
  const destination = useInventoryChoice();
  const [scanning, setScanning] = useState(false);
  const [correcting, setCorrecting] = useState<ScanRow | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  // Sans catalogue, rien à rapprocher : les photos attendent.
  const queued = catalog.count ? (scans ?? []).filter((scan) => scan.status === "queued").length : 0;
  const queue = useScanQueue(queued);
  const [sharing, setSharing] = useScanSharing();
  const importId = useId();
  const sharingId = useId();

  const importFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const files = [...(input.files ?? [])];
    setImportError(null);
    let failed = 0;
    for (const file of files) {
      try {
        await addScan(db, await importPhoto(file));
      } catch {
        failed += 1;
      }
    }
    // Vidé pour pouvoir rechoisir les mêmes photos.
    input.value = "";
    if (failed > 0) setImportError(`${plural(failed, "photo n'a", "photos n'ont")} pas pu être ajoutée${failed > 1 ? "s" : ""}.`);
  };

  return (
    <div className="scans-view" data-testid="scans-view">
      <div>
        <h2 className="page-title">
          Lectures à valider <BetaTag />
        </h2>
        <p className="page-meta">
          Les cartes scannées attendent ici : rien n'entre dans la collection sans votre accord. Les photos
          disparaissent de cet appareil dès que la carte est validée ou corrigée, au plus tard après 7 jours.
        </p>
        <HelpLink topic="scan" testId="help-link-scan" />
      </div>
      <Switch
        id={sharingId}
        checked={sharing}
        onChange={setSharing}
        label="Aider à améliorer la lecture"
        hint="Une partie des photos, tirée au sort, est gardée sur le serveur jusqu'à la fin de l'étude, avec votre réponse et le modèle de l'appareil. Ni votre compte ni la position ne sont enregistrés. Une photo partie ne peut plus être retirée."
        data-testid="scan-sharing"
      />

      {catalog.count === 0 && <CatalogPanel compact />}

      <div className="scans-view__actions">
        <button type="button" className="btn btn-primary" onClick={() => setScanning(true)} data-testid="scan-start">
          <CameraIcon size={18} aria-hidden="true" />
          Scanner en rafale
        </button>
        <label htmlFor={importId} className="btn btn-secondary scans-view__import">
          <ImagesIcon size={18} aria-hidden="true" />
          Choisir des photos
          <input
            id={importId}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(event) => void importFiles(event)}
            data-testid="scan-import"
          />
        </label>
      </div>
      {importError && (
        <p className="error-text" role="alert">
          {importError}
        </p>
      )}

      <QueueStatus state={queue.state} queued={queued} onRetry={queue.retry} />

      {scans === undefined && <LoadingState caption="Lecture des scans…" />}
      {scans?.length === 0 && (
        <p className="hint" data-testid="scans-empty">
          Aucune carte à valider.
        </p>
      )}
      {scans !== undefined && scans.length > 0 && (
        <>
          <InventoryField choice={destination} testId="scan-inventory" help="Les cartes validées y sont rangées." />
          <ul className="scans-list" data-testid="scans-list">
            {scans.map((scan) => (
              <ScanItem key={scan.id} scan={scan} inventory={destination.arg} onCorrect={() => setCorrecting(scan)} />
            ))}
          </ul>
        </>
      )}

      {scanning && (
        <ScanCamera
          onPhoto={async (photo, shot) => {
            await addScan(db, photo, shot);
          }}
          onClose={() => setScanning(false)}
        />
      )}
      {correcting && <ScanCorrection scan={correcting} destination={destination} onClose={() => setCorrecting(null)} />}
    </div>
  );
}

function QueueStatus({ state, queued, onRetry }: { state: QueueState; queued: number; onRetry: () => void }) {
  if (queued === 0) return null;
  if (state === "unavailable") {
    return (
      <div className="notice-block" role="alert" data-testid="scan-queue-status" data-state={state}>
        <p className="notice-block__title">La lecture n'a pas pu démarrer</p>
        <p>
          Ses fichiers se téléchargent à la première utilisation, une dizaine de Mo, puis servent aussi hors ligne. Vos
          photos sont gardées : la lecture reprendra au retour du réseau.
        </p>
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Réessayer
        </button>
      </div>
    );
  }
  return (
    <p className="hint" role="status" data-testid="scan-queue-status" data-state={state}>
      {state === "loading" ? "Préparation de la lecture…" : `Lecture en cours : ${plural(queued, "carte restante", "cartes restantes")}.`}
    </p>
  );
}
