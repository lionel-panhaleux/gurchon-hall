import { useState } from "react";
import { useGuardedAction } from "../../components/useGuardedAction";
import { cardSetLabelById } from "../../labels";
import { useCardSetOptions } from "../stock/useCardSetOptions";
import { imageUrl } from "./studyApi";
import { CONDITIONS, shotLine, type StudyPhoto } from "./studyModel";

/** Une photo de l'étude : l'image, son étiquette, et ce que l'appareil avait lu. */
export function StudyPhotoItem({
  photo,
  onEdit,
  onDelete,
}: {
  photo: StudyPhoto;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}) {
  const cardSets = useCardSetOptions();
  const action = useGuardedAction();
  const [deleting, setDeleting] = useState(false);
  const setLabel = (id: number | null) => (id === null ? "extension inconnue" : cardSetLabelById(id, cardSets.byId));
  const conditions = CONDITIONS.filter(({ code }) => photo.conditions.includes(code)).map(({ label }) => label);
  const { reading, person } = photo;

  return (
    <li className="scan-item" data-testid="study-photo" data-source={photo.source}>
      <img
        className="scan-item__photo"
        src={imageUrl(photo.id)}
        alt={`Photo de ${photo.card_name}`}
        loading="lazy"
      />
      <div className="scan-item__main">
        <p className="scan-item__name">{photo.card_name}</p>
        <p className="scan-item__meta">
          {photo.language_code ?? "langue inconnue"} · {setLabel(photo.card_set_id)}
        </p>
        {reading && (
          <p className="scan-item__meta" data-testid="study-reading">
            {photo.outcome === "validated" ? "Lecture validée" : "Lecture corrigée"}
            {photo.outcome === "corrected" &&
              ` ; proposé : ${reading.card_name ?? "rien"} · ${reading.language_code ?? "langue non lue"} · ${setLabel(reading.card_set_id)}`}
          </p>
        )}
        {[conditions.join(", "), photo.note, shotLine(photo)].filter(Boolean).map((line) => (
          <p key={line} className="scan-item__meta">
            {line}
          </p>
        ))}
        <p className="scan-item__meta">
          {photo.source === "user-submitted" && <span className="beta-tag">Utilisateur</span>}{" "}
          {photo.beta && <span className="beta-tag">Bêta</span>}{" "}
          {new Date(photo.created_at).toLocaleDateString("fr-FR", { timeZone: "UTC" })}
          {person && (
            <span data-testid="study-person">
              {" "}
              · {person.username} ({person.email})
            </span>
          )}
        </p>
        <div className="scan-item__actions">
          <button type="button" className="btn btn-secondary" onClick={onEdit} data-testid="study-edit">
            Corriger
          </button>
          <button
            type="button"
            className="btn-danger-text"
            disabled={action.pending}
            onClick={() => (deleting ? void action.run(onDelete) : setDeleting(true))}
            data-testid="study-delete"
          >
            {deleting ? "Confirmer la suppression" : "Supprimer"}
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
