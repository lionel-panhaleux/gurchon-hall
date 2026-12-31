import { Dexie, type Table } from "dexie";
import { readStock } from "./reads";
import type { VtesOfflineRuntime } from "./runtime";
import type { InventoryKey } from "./types";

/**
 * Les cartes scannées en attente de validation (Lot 22, bêta) : la photo et la
 * lecture proposée. Rien de tout cela ne part au serveur ; seule une carte
 * validée devient un `stock.upsert` ordinaire dans la file.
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
}

export class ScansDb extends Dexie {
  declare scans: Table<ScanRow, string>;

  constructor(accountDbName: string) {
    super(scansDbName(accountDbName));
    this.version(1).stores({ scans: "id, takenAt, status" });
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

export async function addScan(db: ScansDb, photo: Blob, now = Date.now()): Promise<string> {
  const id = crypto.randomUUID();
  await db.scans.add({ id, takenAt: now, photo, status: "queued", reading: null });
  return id;
}

/** Les scans à valider, le plus ancien d'abord. */
export function listScans(db: ScansDb): Promise<ScanRow[]> {
  return db.scans.orderBy("takenAt").toArray();
}

/**
 * Range la lecture d'un scan. `preview` remplace la photo par une version
 * allégée, qui suffit pour vérifier la carte. Sans effet si le scan a été validé,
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
    await db.scans.put({
      ...row,
      photo: reading && preview ? preview : row.photo,
      status: reading ? "read" : "unread",
      reading,
    });
  });
}

/**
 * Supprime les photos de plus de sept jours. La lecture d'une carte reconnue
 * reste à valider, sans sa photo ; un scan sans lecture n'a plus rien à montrer
 * et disparaît avec elle.
 */
export async function deleteExpiredPhotos(db: ScansDb, now = Date.now()): Promise<void> {
  await db.transaction("rw", db.scans, async () => {
    const expired = await db.scans
      .where("takenAt")
      .belowOrEqual(now - PHOTO_RETENTION_MS)
      .toArray();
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
 */
export function confirmScan(
  runtime: Pick<VtesOfflineRuntime, "db" | "actions">,
  db: ScansDb,
  id: string,
  choice: ScanChoice,
): Promise<boolean> {
  const run = lastConfirm.then(async () => {
    if (!(await db.scans.get(id))) return false;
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
    await db.scans.delete(id);
    return true;
  });
  lastConfirm = run.catch(() => {});
  return run;
}
