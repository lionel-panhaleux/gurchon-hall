import { useCallback, useId, useState, type ChangeEvent } from "react";
import { CameraIcon, ImagesIcon } from "@phosphor-icons/react";
import { useApiClient } from "../../app/apiClientContext";
import { LoadingState } from "../../components/Loading";
import { plural } from "../../labels";
import { useLiveQuery } from "../../offline/react";
import { useRoleRefresh } from "../auth/useRoleRefresh";
import { addStudyDraft, readLocalAccount, useVtesOffline, type StudyDraft } from "../../offline/vtes";
import { importPhoto } from "../scan/camera";
import { ScanCamera } from "../scan/ScanCamera";
import { ScanPhoto } from "../scan/ScanPhoto";
import { useScansDb } from "../scan/useScans";
import { StudyLabelSheet } from "./StudyLabelSheet";
import { StudyPhotoItem } from "./StudyPhotoItem";
import { deletePhoto, imageUrl, relabelPhoto, sendDraft, valueOf } from "./studyApi";
import { canStudy, type StudyBench, type StudyLabel, type StudyPhoto, type StudySource } from "./studyModel";
import { useStudyPhotos } from "./useStudyPhotos";
import "../scan/scans.css";
import "./study.css";

/**
 * Étude du scan (`#/etude`, Lot 22) : les photos étiquetées qui mesurent la lecture
 * des cartes. Un testeur y gère les siennes ; un administrateur les voit toutes,
 * scans d'utilisateurs compris.
 */
export function StudyPage() {
  const { db } = useVtesOffline();
  const account = useLiveQuery(useCallback(() => readLocalAccount(db), [db]));
  useRoleRefresh();
  if (account === undefined) return <LoadingState caption="Lecture du compte…" />;
  return (
    <div className="page study-page" data-testid="study-page">
      <h2 className="page-title">Étude du scan</h2>
      {canStudy(account?.role) ? (
        <Study admin={account?.role === "admin"} />
      ) : (
        <p className="hint" data-testid="study-forbidden">
          Cet écran est réservé aux testeurs du scan.
        </p>
      )}
    </div>
  );
}

function Study({ admin }: { admin: boolean }) {
  const client = useApiClient();
  const scansDb = useScansDb();
  const [source, setSource] = useState<StudySource | null>(null);
  const photos = useStudyPhotos(source);
  const [editing, setEditing] = useState<StudyPhoto | null>(null);
  const filterId = useId();

  return (
    <>
      <p className="page-meta">
        {admin
          ? "Toutes les photos, celles des testeurs et les scans donnés par les utilisateurs."
          : "Vous ne voyez que vos photos. Elles sont enregistrées avec votre compte et gardées jusqu'à la fin de l'étude."}
      </p>
      <Drafts
        onSend={async (draft, label) => {
          valueOf(await sendDraft(client, draft, label));
          await scansDb.studyDrafts.delete(draft.id);
          await photos.reload();
        }}
      />
      {photos.error && (
        <p className="error-text" role="alert" data-testid="study-error">
          {photos.error}{" "}
          <button type="button" className="btn btn-secondary" onClick={() => void photos.reload()}>
            Réessayer
          </button>
        </p>
      )}
      {!photos.data && !photos.error && <LoadingState caption="Lecture des photos…" />}
      {photos.data && (
        <>
          <Benches benches={photos.data.benches} />
          <section aria-labelledby={`${filterId}-title`}>
            <h3 id={`${filterId}-title`} className="kicker">
              Photos envoyées ({photos.data.total})
            </h3>
            {admin && (
              <div className="field">
                <label htmlFor={filterId}>Provenance</label>
                <select
                  id={filterId}
                  className="underline-field"
                  value={source ?? ""}
                  onChange={(event) => setSource((event.target.value || null) as StudySource | null)}
                  data-testid="study-source"
                >
                  <option value="">Toutes</option>
                  <option value="study">Testeurs</option>
                  <option value="user-submitted">Utilisateurs</option>
                </select>
              </div>
            )}
            <ul className="scans-list" data-testid="study-photos">
              {photos.data.items.map((photo) => (
                <StudyPhotoItem
                  key={photo.id}
                  photo={photo}
                  onEdit={() => setEditing(photo)}
                  onDelete={async () => {
                    valueOf(await deletePhoto(client, photo.id));
                    await photos.reload();
                  }}
                />
              ))}
            </ul>
            {photos.data.items.length < photos.data.total && (
              <button type="button" className="btn btn-secondary" onClick={() => void photos.more()} data-testid="study-more">
                Afficher plus
              </button>
            )}
          </section>
        </>
      )}
      {editing && (
        <StudyLabelSheet
          title="Corriger l'étiquette"
          photo={<img className="scan-correction__photo" src={imageUrl(editing.id)} alt="Photo de la carte" />}
          initial={editing}
          onSave={async ({ card_id, card_set_id, language_code, conditions, note }) => {
            const label = { card_id, card_set_id, language_code, conditions, note };
            valueOf(await relabelPhoto(client, editing.id, label));
            await photos.reload();
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** Les photos prises et pas encore étiquetées : elles attendent sur l'appareil. */
function Drafts({ onSend }: { onSend: (draft: StudyDraft, label: StudyLabel) => Promise<void> }) {
  const db = useScansDb();
  const query = useCallback(() => db.studyDrafts.orderBy("takenAt").toArray(), [db]);
  const drafts = useLiveQuery(query) ?? [];
  const [shooting, setShooting] = useState(false);
  const [labelling, setLabelling] = useState<StudyDraft | null>(null);
  const [failed, setFailed] = useState(0);
  const importId = useId();

  const importFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    let refused = 0;
    for (const file of [...(input.files ?? [])]) {
      try {
        await addStudyDraft(db, await importPhoto(file), { capture: "gallery" });
      } catch {
        refused += 1;
      }
    }
    input.value = "";
    setFailed(refused);
  };

  return (
    <section className="study-drafts">
      <div className="scans-view__actions">
        <button type="button" className="btn btn-primary" onClick={() => setShooting(true)} data-testid="study-shoot">
          <CameraIcon size={18} aria-hidden="true" />
          Photographier des cartes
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
            data-testid="study-import"
          />
        </label>
      </div>
      {failed > 0 && (
        <p className="error-text" role="alert">
          {plural(failed, "photo n'a", "photos n'ont")} pas pu être ajoutée{failed > 1 ? "s" : ""}.
        </p>
      )}
      {drafts.length > 0 && (
        <>
          <p className="page-meta" data-testid="study-drafts-count">
            {plural(drafts.length, "photo à étiqueter", "photos à étiqueter")}, sur cet appareil seulement.
          </p>
          <ul className="study-drafts__list">
            {drafts.map((draft, index) => (
              <li key={draft.id}>
                <button
                  type="button"
                  className="study-drafts__open"
                  aria-label={`Étiqueter la photo ${index + 1}`}
                  onClick={() => setLabelling(draft)}
                  data-testid="study-draft"
                >
                  <ScanPhoto photo={draft.photo} alt="" className="scan-item__photo" />
                </button>
                <button type="button" className="btn-danger-text" onClick={() => void db.studyDrafts.delete(draft.id)}>
                  Supprimer
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {shooting && (
        <ScanCamera onPhoto={(photo, shot) => addStudyDraft(db, photo, shot)} onClose={() => setShooting(false)} />
      )}
      {labelling && (
        <StudyLabelSheet
          title="Étiqueter la photo"
          photo={<ScanPhoto photo={labelling.photo} alt="Photo à étiqueter" className="scan-correction__photo" />}
          onSave={(label) => onSend(labelling, label)}
          onClose={() => setLabelling(null)}
        />
      )}
    </section>
  );
}

function Benches({ benches }: { benches: StudyBench[] }) {
  return (
    <details className="study-benches">
      <summary>Bancs de mesure</summary>
      <ul data-testid="study-benches">
        {benches.map((bench) => (
          <li key={bench.name}>
            <span className="study-benches__name">{bench.label}</span>
            <span>
              {bench.count} / {bench.target}
              {bench.user_submitted > 0 && bench.name !== "users" && `, dont ${bench.user_submitted} d'utilisateurs`}
            </span>
            <span className="page-meta">{bench.description}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
