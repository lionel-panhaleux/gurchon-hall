import { afterEach, describe, expect, it } from "vitest";
import { Dexie } from "dexie";
import {
  PHOTO_RETENTION_MS,
  addScan,
  confirmScan,
  createVtesOffline,
  deleteExpiredPhotos,
  listScans,
  readStock,
  saveReading,
  scansDbName,
  scansDbOf,
  type ScanReading,
  type VtesOfflineRuntime,
} from "../../../src/offline/vtes";
import { refreshCardSets, refreshCatalog } from "../../../src/offline/vtes/refresh";
import { createFakeServer } from "./fakeServer";
import { freshDbName, manualTimers } from "./helpers";

/** Lot 22 : les cartes scannées en attente, leur durée de garde et leur validation. */

const NOW = Date.UTC(2026, 11, 31, 12);
const photo = () => new Blob(["photo"], { type: "image/jpeg" });
const READING: ScanReading = { cardIds: [1, 2], cardSetId: 9, setSure: true, languageCode: "FR" };

const runtimes: VtesOfflineRuntime[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) {
    runtime.stop();
    await runtime.engine.whenIdle();
    runtime.dispose();
  }
});

async function setup() {
  const server = createFakeServer();
  const runtime = createVtesOffline({
    client: server.client,
    dbName: freshDbName("scans"),
    autoRefresh: false,
    engine: { lockName: null, timers: manualTimers().timers, backoff: { jitter: 0 } },
  });
  runtimes.push(runtime);
  await refreshCatalog(server.client, runtime.db);
  await refreshCardSets(server.client, runtime.db);
  return { runtime, db: scansDbOf(runtime.db.name) };
}

describe("la durée de garde des photos", () => {
  it("juste avant sept jours, rien ne bouge", async () => {
    const { db } = await setup();
    await addScan(db, photo(), NOW);
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS - 1);
    expect((await listScans(db))[0].photo).not.toBeNull();
  });

  it("à sept jours, une carte reconnue perd sa photo et reste à confirmer ; un scan sans lecture disparaît", async () => {
    const { db } = await setup();
    const read = await addScan(db, photo(), NOW);
    await saveReading(db, read, READING);
    const unread = await addScan(db, photo(), NOW);
    await saveReading(db, unread, null);
    await addScan(db, photo(), NOW);
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS);
    // Une seconde passe ne change plus rien.
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS + 1);
    expect(await listScans(db)).toEqual([
      { id: read, takenAt: NOW, photo: null, status: "read", reading: READING },
    ]);
  });
});

describe("la lecture d'un scan", () => {
  it("remplace la photo par sa version allégée, et la garde entière si rien n'est reconnu", async () => {
    const { db } = await setup();
    const read = await addScan(db, photo(), NOW);
    const unread = await addScan(db, photo(), NOW + 1);
    await saveReading(db, read, READING, new Blob(["petite"]));
    await saveReading(db, unread, null, new Blob(["petite"]));
    expect((await listScans(db)).map((row) => [row.id, row.status])).toEqual([
      [read, "read"],
      [unread, "unread"],
    ]);
  });

  it("arrivée après la suppression du scan, ne le fait pas revenir", async () => {
    const { db } = await setup();
    const id = await addScan(db, photo(), NOW);
    await db.scans.delete(id);
    await saveReading(db, id, READING);
    expect(await listScans(db)).toEqual([]);
  });
});

describe("la confirmation", () => {
  const choice = { cardId: 1, languageCode: "FR", cardSetId: 9, quantity: 1 };

  it("s'ajoute à l'entrée existante sans toucher à ses notes, et supprime le scan avec sa photo", async () => {
    const { runtime, db } = await setup();
    await runtime.actions.saveStock({ cardId: 1, languageCode: "FR", cardSetId: 9, quantityOwned: 2, notes: "Pochettes" });
    const id = await addScan(db, photo(), NOW);
    expect(await confirmScan(runtime, db, id, { ...choice, quantity: 3 })).toBe(true);
    expect(await readStock(runtime.db, { languageCode: "FR", cardSetId: 9 })).toEqual([
      expect.objectContaining({ cardId: 1, quantityOwned: 5, notes: "Pochettes" }),
    ]);
    expect(await listScans(db)).toEqual([]);
  });

  it("deux scans de la même carte confirmés ensemble comptent pour deux, un double appui pour un", async () => {
    const { runtime, db } = await setup();
    const first = await addScan(db, photo(), NOW);
    const second = await addScan(db, photo(), NOW + 1);
    const done = await Promise.all([first, second, second].map((id) => confirmScan(runtime, db, id, choice)));
    expect(done).toEqual([true, true, false]);
    const [entry] = await readStock(runtime.db, { languageCode: "FR", cardSetId: 9 });
    expect(entry.quantityOwned).toBe(2);
  });

  it("refusée, laisse le scan en place et n'empêche pas la suivante", async () => {
    const { runtime, db } = await setup();
    const id = await addScan(db, photo(), NOW);
    const broken = { db: runtime.db, actions: { ...runtime.actions, saveStock: () => Promise.reject(new Error("plein")) } };
    await expect(confirmScan(broken, db, id, choice)).rejects.toThrow("plein");
    expect(await listScans(db)).toHaveLength(1);
    expect(await confirmScan(runtime, db, id, choice)).toBe(true);
  });
});

it("se déconnecter supprime la base des scans", async () => {
  const { runtime, db } = await setup();
  await addScan(db, photo(), NOW);
  const name = scansDbName(runtime.db.name);
  expect(await Dexie.exists(name)).toBe(true);
  await runtime.purge();
  runtimes.length = 0;
  expect(await Dexie.exists(name)).toBe(false);
});
