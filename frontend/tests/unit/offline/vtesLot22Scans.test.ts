import { Blob as NodeBlob } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dexie } from "dexie";
import createClient from "openapi-fetch";
import type { paths } from "../../../src/api-client/schema.d.ts";
import {
  PHOTO_RETENTION_MS,
  addScan,
  confirmScan,
  createVtesOffline,
  deleteExpiredPhotos,
  isScanSharingOn,
  listScans,
  readStock,
  saveReading,
  scansDbName,
  scansDbOf,
  sendContributions,
  setScanSharing,
  type ScanFeedback,
  type ScanReading,
  type ScansDb,
  type VtesOfflineRuntime,
} from "../../../src/offline/vtes";
import { refreshCardSets, refreshCatalog } from "../../../src/offline/vtes/refresh";
import { createFakeServer } from "./fakeServer";
import { freshDbName, manualTimers } from "./helpers";

/** Lot 22 : les cartes scannées en attente, leur durée de garde et leur validation. */

const NOW = Date.UTC(2026, 11, 31, 12);
// Celui de Node : jsdom ne sait ni lire le sien, ni le recopier dans IndexedDB.
const photo = () => new NodeBlob(["photo"], { type: "image/jpeg" }) as unknown as Blob;
/** Un scan jamais tiré pour l'étude, sauf `draw` plus petit. */
const scanAt = (db: ScansDb, takenAt: number, draw = 0.9) =>
  addScan(db, photo(), { capture: "auto", zoom: 2 }, { takenAt, draw });
const READING: ScanReading = { cardIds: [1, 2], cardSetId: 9, setSure: true, languageCode: "FR" };

const VALIDATED = { outcome: "validated" } as const;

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
    await scanAt(db, NOW);
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS - 1);
    expect((await listScans(db))[0].photo).not.toBeNull();
  });

  it("à sept jours, une carte reconnue perd sa photo et reste à confirmer ; un scan sans lecture disparaît", async () => {
    const { db } = await setup();
    const read = await scanAt(db, NOW);
    await saveReading(db, read, READING);
    const unread = await scanAt(db, NOW);
    await saveReading(db, unread, null);
    await scanAt(db, NOW);
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS);
    // Une seconde passe ne change plus rien.
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS + 1);
    expect(await listScans(db)).toEqual([
      { id: read, takenAt: NOW, photo: null, status: "read", reading: READING, shot: { capture: "auto", zoom: 2 }, draw: 0.9, light: false },
    ]);
  });
});

describe("la lecture d'un scan", () => {
  it("remplace la photo par sa version allégée, et la garde entière si rien n'est reconnu", async () => {
    const { db } = await setup();
    const read = await scanAt(db, NOW);
    const unread = await scanAt(db, NOW + 1);
    await saveReading(db, read, READING, new Blob(["petite"]));
    await saveReading(db, unread, null, new Blob(["petite"]));
    expect((await listScans(db)).map((row) => [row.id, row.status])).toEqual([
      [read, "read"],
      [unread, "unread"],
    ]);
  });

  it("arrivée après la suppression du scan, ne le fait pas revenir", async () => {
    const { db } = await setup();
    const id = await scanAt(db, NOW);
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
    const id = await scanAt(db, NOW);
    expect(await confirmScan(runtime, db, id, { ...choice, quantity: 3 }, VALIDATED)).toBe(true);
    expect(await readStock(runtime.db, { languageCode: "FR", cardSetId: 9 })).toEqual([
      expect.objectContaining({ cardId: 1, quantityOwned: 5, notes: "Pochettes" }),
    ]);
    expect(await listScans(db)).toEqual([]);
  });

  it("deux scans de la même carte confirmés ensemble comptent pour deux, un double appui pour un", async () => {
    const { runtime, db } = await setup();
    const first = await scanAt(db, NOW);
    const second = await scanAt(db, NOW + 1);
    const done = await Promise.all([first, second, second].map((id) => confirmScan(runtime, db, id, choice, VALIDATED)));
    expect(done).toEqual([true, true, false]);
    const [entry] = await readStock(runtime.db, { languageCode: "FR", cardSetId: 9 });
    expect(entry.quantityOwned).toBe(2);
  });

  it("refusée, laisse le scan en place et n'empêche pas la suivante", async () => {
    const { runtime, db } = await setup();
    const id = await scanAt(db, NOW);
    const broken = { db: runtime.db, actions: { ...runtime.actions, saveStock: () => Promise.reject(new Error("plein")) } };
    await expect(confirmScan(broken, db, id, choice, VALIDATED)).rejects.toThrow("plein");
    expect(await listScans(db)).toHaveLength(1);
    expect(await confirmScan(runtime, db, id, choice, VALIDATED)).toBe(true);
  });
});

it("se déconnecter supprime la base des scans", async () => {
  const { runtime, db } = await setup();
  await scanAt(db, NOW);
  const name = scansDbName(runtime.db.name);
  expect(await Dexie.exists(name)).toBe(true);
  await runtime.purge();
  runtimes.length = 0;
  expect(await Dexie.exists(name)).toBe(false);
});

describe("les photos données à l'étude", () => {
  const choice = { cardId: 2, languageCode: "FR", cardSetId: 9, quantity: 1 };
  const CORRECTED = { outcome: "corrected" } as const;
  const device = { device: "Pixel 8", browser: "Chrome 143" };
  const client = (respond: (body: Record<string, unknown>, path: string) => Response) => {
    const sent: Array<Record<string, unknown>> = [];
    const fetch = async (request: Request) => {
      const body = await request.json();
      sent.push(body);
      return respond(body, new URL(request.url).pathname);
    };
    return { sent, client: createClient<paths>({ baseUrl: "http://etude.test", fetch }) };
  };
  const status = (code: number) => new Response(code === 204 ? null : "{}", { status: code });

  it("une correction sur deux et une validation sur trois, tirées à la prise", async () => {
    const { runtime, db } = await setup();
    const give = async (draw: number, feedback: ScanFeedback) => {
      const id = await scanAt(db, NOW, draw);
      await saveReading(db, id, READING, new Blob(["petite"]));
      await confirmScan(runtime, db, id, choice, feedback);
      const kept = await db.contributions.count();
      await db.contributions.clear();
      return kept;
    };
    expect([
      await give(0.49, CORRECTED),
      await give(0.5, CORRECTED),
      await give(0.33, VALIDATED),
      await give(0.34, VALIDATED),
    ]).toEqual([1, 0, 1, 0]);
  });

  it("garde la photo entière, sans lien avec le scan ni avec le compte", async () => {
    const { runtime, db } = await setup();
    const id = await scanAt(db, NOW, 0.1);
    await saveReading(db, id, { ...READING, ms: 2400 }, new Blob(["petite"]));
    await confirmScan(runtime, db, id, choice, CORRECTED);
    const [kept] = await db.contributions.toArray();
    expect(kept.id).not.toBe(id);
    expect(kept.body).toEqual({
      card_id: 2,
      card_set_id: 9,
      language_code: "FR",
      outcome: "corrected",
      contact: false,
      reading: { card_id: 1, card_set_id: 9, language_code: "FR" },
      read_ms: 2400,
      capture: "auto",
      zoom: 2,
    });
    const server = client(() => status(204));
    await sendContributions(server.client, db, device);
    expect(server.sent).toEqual([{ ...kept.body, ...device, photo: btoa("photo") }]);
    expect(await db.contributions.count()).toBe(0);
  });

  it("supprimer un scan ne donne rien, et une photo déjà allégée non plus", async () => {
    const { runtime, db } = await setup();
    await setScanSharing(db, false);
    const id = await scanAt(db, NOW, 0.1);
    await saveReading(db, id, READING, new Blob(["petite"]));
    await setScanSharing(db, true);
    await confirmScan(runtime, db, id, choice, CORRECTED);
    await db.scans.delete(await scanAt(db, NOW, 0.1));
    expect(await db.contributions.count()).toBe(0);
  });

  it("couper le partage vide la file et arrête les dons ; le refus survit à la déconnexion", async () => {
    const { runtime, db } = await setup();
    const give = async () => confirmScan(runtime, db, await scanAt(db, NOW, 0.1), choice, CORRECTED);
    await give();
    await setScanSharing(db, false);
    await give();
    expect(await db.contributions.count()).toBe(0);
    await runtime.purge();
    runtimes.length = 0;
    expect(isScanSharingOn(db.name)).toBe(false);
  });

  it("sans stockage pour garder un refus, rien ne part", () => {
    const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("refusé");
    });
    expect(isScanSharingOn("x")).toBe(false);
    storage.mockRestore();
  });

  it("un échec passager garde tout, un refus définitif écarte la photo", async () => {
    const { runtime, db } = await setup();
    for (const at of [NOW, NOW + 1]) await confirmScan(runtime, db, await scanAt(db, at, 0.1), choice, CORRECTED);
    for (const code of [401, 429, 507]) {
      const server = client(() => status(code));
      await sendContributions(server.client, db, device);
      expect(server.sent).toHaveLength(1);
    }
    expect(await db.contributions.count()).toBe(2);
    let calls = 0;
    await sendContributions(client(() => status(++calls === 1 ? 422 : 503)).client, db, device);
    expect((await db.contributions.toArray()).map((row) => row.takenAt)).toEqual([NOW + 1]);
  });

  it("une photo qui n'a pas pu partir en sept jours disparaît", async () => {
    const { runtime, db } = await setup();
    await confirmScan(runtime, db, await scanAt(db, NOW, 0.1), choice, CORRECTED);
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS - 1);
    expect(await db.contributions.count()).toBe(1);
    await deleteExpiredPhotos(db, NOW + PHOTO_RETENTION_MS);
    expect(await db.contributions.count()).toBe(0);
  });
});
