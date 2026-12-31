import { Dexie, type Table } from "dexie";
import { readStock } from "./reads";
import type { VtesOfflineRuntime } from "./runtime";
import { contributionOf, isDrawn, isScanSharingOn, type Contribution, type ScanFeedback } from "./scanStudy";
import type { InventoryKey } from "./types";

/**
 * Les cartes scannées en attente de validation (Lot 22, bêta) : la photo et la
 * lecture proposée. Une carte validée devient un `stock.upsert` ordinaire dans la
 * file. Une partie des photos validées ou corrigées, tirée au sort, part à l'étude
 * si l'utilisateur ne l'a pas refusé (`scanStudy.ts`).
 *
 * Une base IndexedDB à part, à côté de celle du compte : le miroir garde sa
 * version Dexie, si bien qu'un retour à une version sans scan l'ouvre encore.
 */

/** Durée de garde d'une photo non validée. */
export const PHOTO_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Ce que la lecture propose ; tout se corrige avant la validation. */
export interface ScanReading {
  /** Cartes proposées, la plus probable en tête (trois au plus, une au moins). */
  cardIds: number[];
  /** Extension proposée pour la première carte. */
  cardSetId: number | null;
  /** Faux quand rien sur la carte ne désigne l'extension : c'est la plus récente. */
  setSure: boolean;
  /** Code de langue de l'application (`FR`), nul si la lecture n'en dit rien. */
  languageCode: string | null;
  /** Durée de la lecture, en millisecondes. */
  ms?: number;
}

/** Les réglages de la prise de vue, joints à une photo donnée à l'étude. */
export interface ScanShot {
  capture: "auto" | "shutter" | "camera" | "gallery";
  zoom?: number;
}

export interface ScanRow {
  id: string;
  /** Instant de la prise de vue, en millisecondes : il fixe la fin de garde de la photo. */
  takenAt: number;
  /** Nulle une fois la durée de garde passée. */
  photo: Blob | null;
  /** `queued` : à lire ; `read` : une carte proposée ; `unread` : rien de reconnu. */
  status: "queued" | "read" | "unread";
  reading: ScanReading | null;
  shot: ScanShot;
  /** Tirage au sort fait à la prise, de 0 à 1 : il dit si la photo ira à l'étude (`isDrawn`). */
  draw: number;
  /** Vrai une fois la photo remplacée par sa version allégée, inutile à l'étude. */
  light?: boolean;
}

/** Une photo du jeu d'étude, prise par un testeur et pas encore étiquetée. */
export interface StudyDraft {
  id: string;
  takenAt: number;
  photo: Blob;
  shot: ScanShot;
}

export class ScansDb extends Dexie {
  declare scans: Table<ScanRow, string>;
  /** Photos données à l'étude, en attente de réseau. */
  declare contributions: Table<Contribution, string>;
  declare studyDrafts: Table<StudyDraft, string>;

  constructor(accountDbName: string) {
    super(scansDbName(accountDbName));
    this.version(1).stores({
      scans: "id, takenAt, status",
      contributions: "id, takenAt",
      studyDrafts: "id, takenAt",
    });
  }
}

export function scansDbName(accountDbName: string): string {
  return `${accountDbName}-scans`;
}

const opened = new Map<string, ScansDb>();

/** La base des scans d'un compte, ouverte une fois. */
export function scansDbOf(accountDbName: string): ScansDb {
  let db = opened.get(accountDbName);
  if (!db) {
    db = new ScansDb(accountDbName);
    opened.set(accountDbName, db);
  }
  return db;
}

/** À la déconnexion : les photos partent avec le reste des données du compte. */
export async function deleteScansDb(accountDbName: string): Promise<void> {
  const db = scansDbOf(accountDbName);
  opened.delete(accountDbName);
  await db.delete();
}

export async function addScan(
  db: ScansDb,
  photo: Blob,
  shot: ScanShot = { capture: "gallery" },
  { takenAt = Date.now(), draw = Math.random() } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  await db.scans.add({ id, takenAt, photo, status: "queued", reading: null, shot, draw });
  return id;
}

/** Une photo prise pour l'étude : elle attend son étiquette, sans passer par la lecture. */
export async function addStudyDraft(db: ScansDb, photo: Blob, shot: ScanShot): Promise<void> {
  await db.studyDrafts.add({ id: crypto.randomUUID(), takenAt: Date.now(), photo, shot });
}

/** Les scans à valider, le plus ancien d'abord. */
export function listScans(db: ScansDb): Promise<ScanRow[]> {
  return db.scans.orderBy("takenAt").toArray();
}

/**
 * Range la lecture d'un scan. `preview` remplace la photo par une version
 * allégée, qui suffit pour vérifier la carte, sauf si elle peut encore être tirée
 * pour l'étude, qui a besoin de l'image entière. Sans effet si le scan a été validé,
 * supprimé ou vidé de sa photo entre-temps.
 */
export async function saveReading(
  db: ScansDb,
  id: string,
  reading: ScanReading | null,
  preview: Blob | null = null,
): Promise<void> {
  await db.transaction("rw", db.scans, async () => {
    const row = await db.scans.get(id);
    if (!row?.photo) return;
    const kept = isScanSharingOn(db.name) && isDrawn(row.draw, "corrected");
    const light = reading !== null && preview !== null && !kept;
    await db.scans.put({
      ...row,
      photo: light ? preview : row.photo,
      light,
      status: reading ? "read" : "unread",
      reading,
    });
  });
}

/**
 * Supprime les photos de plus de sept jours. La lecture d'une carte reconnue
 * reste à valider, sans sa photo ; un scan sans lecture n'a plus rien à montrer
 * et disparaît avec elle, comme une photo pour l'étude qui n'a pas pu partir.
 */
export async function deleteExpiredPhotos(db: ScansDb, now = Date.now()): Promise<void> {
  const limit = now - PHOTO_RETENTION_MS;
  await db.transaction("rw", db.scans, db.contributions, async () => {
    await db.contributions.where("takenAt").belowOrEqual(limit).delete();
    const expired = await db.scans.where("takenAt").belowOrEqual(limit).toArray();
    for (const row of expired) {
      if (!row.reading) await db.scans.delete(row.id);
      else if (row.photo) await db.scans.put({ ...row, photo: null });
    }
  });
}

/** La carte telle que l'utilisateur la valide, corrigée ou non. */
export interface ScanChoice {
  cardId: number;
  languageCode: string;
  cardSetId: number;
  quantity: number;
  /** Rangement de destination, « Non rangé » si omis. */
  inventory?: InventoryKey;
}

let lastConfirm: Promise<unknown> = Promise.resolve();

/**
 * Valide un scan : ses exemplaires s'ajoutent à la collection, puis le scan et sa
 * photo sont supprimés. Rend faux si le scan n'existe plus (double appui).
 *
 * `stock.upsert` porte un état et non un ajout : les validations passent donc
 * l'une après l'autre, pour que deux scans de la même carte comptent pour deux.
 *
 * `feedback` dit ce que l'utilisateur a fait de la lecture. Si la photo est tirée
 * au sort, elle passe dans la file de l'étude au lieu de disparaître.
 */
export function confirmScan(
  runtime: Pick<VtesOfflineRuntime, "db" | "actions">,
  db: ScansDb,
  id: string,
  choice: ScanChoice,
  feedback: ScanFeedback,
): Promise<boolean> {
  const run = lastConfirm.then(async () => {
    const row = await db.scans.get(id);
    if (!row) return false;
    const { cardId, languageCode, cardSetId, inventory } = choice;
    const entries = await readStock(runtime.db, { languageCode, cardSetId, inventory });
    const entry = entries.find((candidate) => candidate.cardId === cardId);
    await runtime.actions.saveStock({
      cardId,
      languageCode,
      cardSetId,
      quantityOwned: (entry?.quantityOwned ?? 0) + choice.quantity,
      notes: entry?.notes ?? null,
      inventory,
    });
    const contribution = contributionOf(row, choice, feedback, isScanSharingOn(db.name));
    await db.transaction("rw", db.scans, db.contributions, async () => {
      if (contribution) await db.contributions.add(contribution);
      await db.scans.delete(id);
    });
    return true;
  });
  lastConfirm = run.catch(() => {});
  return run;
}
