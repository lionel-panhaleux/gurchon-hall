import type { components } from "../../api-client/schema.d.ts";
import type { ScanChoice, ScanRow, ScansDb } from "./scans";
import type { ApiClient } from "./types";

/**
 * Les scans donnés à l'étude de la lecture (Lot 22, bêta). Une correction sur deux
 * et une validation sur trois partent au serveur avec la réponse de l'utilisateur,
 * sans lien vers son compte, sauf accord ponctuel. Le tirage se fait à la prise :
 * une photo qui ne partira pas est allégée tout de suite.
 */

type Schemas = components["schemas"];

export type ScanOutcome = Schemas["ScanOutcome"];

/** Part des scans donnés à l'étude, selon ce que l'utilisateur a fait de la lecture. */
const SHARES: Record<ScanOutcome, number> = { corrected: 1 / 2, validated: 1 / 3 };

export const isDrawn = (draw: number, outcome: ScanOutcome): boolean => draw < SHARES[outcome];

/** Ce que l'utilisateur a fait de la lecture, et s'il accepte d'être recontacté. */
export interface ScanFeedback {
  outcome: ScanOutcome;
  contact?: boolean;
}

export interface Contribution {
  id: string;
  takenAt: number;
  photo: Blob;
  body: Omit<Schemas["ScanContribution"], "photo" | "device" | "browser">;
}

/** Vrai si ce scan, traité ainsi, partira à l'étude. */
export function willContribute(row: ScanRow, outcome: ScanOutcome, sharing: boolean): boolean {
  return sharing && row.photo !== null && !row.light && isDrawn(row.draw, outcome);
}

/** Ce qui partira à l'étude, ou rien. L'identifiant est neuf : il ne dit rien du scan. */
export function contributionOf(
  row: ScanRow,
  choice: ScanChoice,
  { outcome, contact = false }: ScanFeedback,
  sharing: boolean,
): Contribution | null {
  if (!row.photo || !willContribute(row, outcome, sharing)) return null;
  const { reading, shot } = row;
  return {
    id: crypto.randomUUID(),
    takenAt: row.takenAt,
    photo: row.photo,
    body: {
      card_id: choice.cardId,
      card_set_id: choice.cardSetId,
      language_code: choice.languageCode,
      outcome,
      contact,
      reading: {
        card_id: reading?.cardIds[0] ?? null,
        card_set_id: reading?.cardSetId ?? null,
        language_code: reading?.languageCode ?? null,
      },
      read_ms: reading?.ms ?? null,
      capture: shot.capture,
      zoom: shot.zoom ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// Accord
// ---------------------------------------------------------------------------

/** Hors d'IndexedDB : le refus survit à une déconnexion, qui vide les bases. */
const keyOf = (scansDbName: string) => `gurchon-hall:scan-sharing:${scansDbName}`;
const listeners = new Set<() => void>();

export function subscribeScanSharing(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Activé par défaut. Sans stockage, un refus ne se garderait pas : rien ne part. */
export function isScanSharingOn(scansDbName: string): boolean {
  try {
    return window.localStorage.getItem(keyOf(scansDbName)) !== "off";
  } catch {
    return false;
  }
}

/** Couper le partage retire aussi les photos qui attendaient de partir. */
export async function setScanSharing(db: ScansDb, on: boolean): Promise<void> {
  if (on) window.localStorage.removeItem(keyOf(db.name));
  else window.localStorage.setItem(keyOf(db.name), "off");
  for (const listener of listeners) listener();
  if (!on) await db.contributions.clear();
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

export interface DeviceInfo {
  device: string | null;
  browser: string | null;
}

/** Refus passagers : session à rouvrir, trop d'envois, place prise ou serveur en panne. */
const isTemporary = (status: number) => status === 401 || status === 408 || status === 429 || status >= 500;

export async function toBase64(photo: Blob): Promise<string> {
  const bytes = new Uint8Array(await photo.arrayBuffer());
  let binary = "";
  // Par morceaux : `fromCharCode` déborde la pile avec un million d'arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Envoie les photos en attente, la plus ancienne d'abord, et s'arrête au premier
 * échec passager ; le reste attend. Une photo refusée pour de bon est abandonnée.
 */
export async function sendContributions(client: ApiClient, db: ScansDb, device: DeviceInfo): Promise<void> {
  for (;;) {
    const next = await db.contributions.orderBy("takenAt").first();
    if (!next) return;
    const { response } = await client.PUT("/etude/contributions/{photo_id}", {
      params: { path: { photo_id: next.id } },
      body: { ...next.body, ...device, photo: await toBase64(next.photo) },
    });
    if (!response.ok && isTemporary(response.status)) return;
    await db.contributions.delete(next.id);
  }
}
