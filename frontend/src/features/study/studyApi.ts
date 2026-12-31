import { API_BASE_URL } from "../../api-client/client";
import type { ApiClient, StudyDraft } from "../../offline/vtes";
import { toBase64 } from "../../offline/vtes";
import { attempt, failureOf, type ApiOutcome } from "../auth/accountApi";
import { deviceInfo } from "../scan/deviceInfo";
import type { StudyBench, StudyLabel, StudyPhoto, StudySource } from "./studyModel";

/** Routes `/etude` de l'écran d'étude (Lot 22), en ligne seulement. */

export const PAGE_SIZE = 20;

export interface PhotoPage {
  items: StudyPhoto[];
  total: number;
}

export function listPhotos(
  client: ApiClient,
  source: StudySource | null,
  offset: number,
): Promise<ApiOutcome<PhotoPage>> {
  return attempt(async () => {
    const { data, error, response } = await client.GET("/etude/photos", {
      params: { query: { limit: PAGE_SIZE, offset, ...(source ? { source } : {}) } },
    });
    return data ? { kind: "ok", value: data } : failureOf(response, error);
  });
}

export function listBenches(client: ApiClient): Promise<ApiOutcome<StudyBench[]>> {
  return attempt(async () => {
    const { data, error, response } = await client.GET("/etude/bancs");
    return data ? { kind: "ok", value: data } : failureOf(response, error);
  });
}

export function sendDraft(client: ApiClient, draft: StudyDraft, label: StudyLabel): Promise<ApiOutcome<StudyPhoto>> {
  return attempt(async () => {
    const { data, error, response } = await client.PUT("/etude/photos/{photo_id}", {
      params: { path: { photo_id: draft.id } },
      body: { ...label, ...draft.shot, ...(await deviceInfo()), photo: await toBase64(draft.photo) },
    });
    return data ? { kind: "ok", value: data } : failureOf(response, error);
  });
}

export function relabelPhoto(client: ApiClient, id: string, label: StudyLabel): Promise<ApiOutcome<StudyPhoto>> {
  return attempt(async () => {
    const { data, error, response } = await client.PATCH("/etude/photos/{photo_id}", {
      params: { path: { photo_id: id } },
      body: label,
    });
    return data ? { kind: "ok", value: data } : failureOf(response, error);
  });
}

export function deletePhoto(client: ApiClient, id: string): Promise<ApiOutcome<null>> {
  return attempt(async () => {
    const { error, response } = await client.DELETE("/etude/photos/{photo_id}", {
      params: { path: { photo_id: id } },
    });
    return response.ok ? { kind: "ok", value: null } : failureOf(response, error);
  });
}

/** Adresse de l'image, chargée par `<img>` : le cookie de session part avec, front et API étant du même site. */
export const imageUrl = (id: string): string => `${API_BASE_URL}/etude/photos/${id}/image`;

/** Rend la valeur, ou lève le message à montrer (`useGuardedAction`). */
export function valueOf<T>(outcome: ApiOutcome<T>): T {
  if (outcome.kind === "ok") return outcome.value;
  if (outcome.kind === "network") throw new Error("Le serveur est injoignable. Réessayez une fois en ligne.");
  if (outcome.kind === "unauthenticated") throw new Error("Votre session a expiré : reconnectez-vous.");
  throw new Error(outcome.message);
}
