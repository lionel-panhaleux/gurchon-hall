import type { components } from "../../api-client/schema.d.ts";

type Schemas = components["schemas"];

export type StudyPhoto = Schemas["StudyPhotoRead"];
export type StudyBench = Schemas["StudyBenchRead"];
export type StudySource = Schemas["StudyPhotoSource"];
export type StudyCondition = Schemas["StudyCondition"];
/** L'étiquette d'une photo, telle qu'elle part au serveur. */
export type StudyLabel = Required<Omit<Schemas["StudyPhotoUpdate"], "card_id">> & { card_id: number };

export const CONDITIONS: ReadonlyArray<{ code: StudyCondition; label: string }> = [
  { code: "angle", label: "De biais" },
  { code: "glare", label: "Reflet" },
  { code: "sleeve", label: "Sous pochette" },
  { code: "low-light", label: "Peu de lumière" },
  { code: "blur", label: "Floue" },
  { code: "set-not-listed", label: "Extension absente de la liste" },
];

export const NOTE_MAX = 200;

/** Le jeu d'étude s'ouvre aux testeurs et aux administrateurs ; le serveur le vérifie. */
export const canStudy = (role: Schemas["UserRole"] | undefined): boolean => role === "tester" || role === "admin";

const CAPTURES: Record<Schemas["CaptureMode"], string> = {
  auto: "déclenchement automatique",
  shutter: "déclenchement manuel",
  camera: "appareil photo",
  gallery: "photo choisie",
};

/** Les conditions de la prise, sur une ligne. */
export function shotLine(photo: StudyPhoto): string {
  return [
    photo.capture && CAPTURES[photo.capture],
    photo.zoom && `zoom ${photo.zoom}×`,
    photo.device,
    photo.browser,
    photo.read_ms !== null && `lue en ${(photo.read_ms / 1000).toFixed(1).replace(".", ",")} s`,
  ]
    .filter(Boolean)
    .join(" · ");
}
