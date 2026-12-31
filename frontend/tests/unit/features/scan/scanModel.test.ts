import { describe, expect, it } from "vitest";
import type { CardReader } from "../../../../src/features/scan/scanClient";
import { scanCardsFrom, withTranslatedTexts } from "../../../../src/features/scan/scanCatalog";
import { daysLeft, differencesOf, doubtsOf, draftFor } from "../../../../src/features/scan/scanDraft";
import { ScanQueue } from "../../../../src/features/scan/scanQueue";
import { readingOf } from "../../../../src/features/scan/scanReading";
import { addScan, listScans, scansDbOf, type CardRow, type ScanReading, type ScanRow } from "../../../../src/offline/vtes";
import { freshDbName } from "../../offline/helpers";

const card = (over: Partial<CardRow> = {}): CardRow =>
  ({
    id: 1,
    veknId: 100119,
    name: "Awe",
    category: "library",
    groupCode: null,
    advanced: false,
    cardSetIds: [5, 6],
    latestCardSetId: 6,
    ...over,
  }) as CardRow;

const READING: ScanReading = { cardIds: [1], cardSetId: 5, setSure: true, languageCode: "EN" };
const row = (reading: ScanReading | null): ScanRow => ({ id: "a", takenAt: 0, photo: null, status: "read", reading, shot: { capture: "auto" }, draw: 1 });

describe("scanCardsFrom", () => {
  it("met le catalogue du miroir au format de la librairie, l'extension désignée par son identifiant", () => {
    const details = { cardText: "Only usable…", translatedNames: [{ languageCode: "FR", name: "Effroi" }] };
    const catalog = { cards: [{ card: card(), details }, { card: card({ id: 2 }) }] };
    const sets = new Map([[5, { id: 5, fullName: "Sabbat", company: "WotC", releaseDate: "1996-10-28" }]]);
    const cards = scanCardsFrom(catalog as never, sets as never);
    expect(cards[0]).toEqual({
      id: 1,
      veknId: 100119,
      name: "Awe",
      kind: "library",
      group: null,
      advanced: false,
      translatedNames: { fr: "Effroi" },
      texts: { en: "Only usable…" },
      printings: [
        { setCode: "5", setName: "Sabbat", company: "WotC", dates: ["1996-10-28"] },
        { setCode: "6", setName: "", company: "", dates: [] },
      ],
    });
    expect(cards[1]).toMatchObject({ translatedNames: {}, texts: {} });
    expect(withTranslatedTexts(cards, { 100119: { fr: "Texte" } })[0].texts).toEqual({ en: "Only usable…", fr: "Texte" });
    expect(withTranslatedTexts(cards, {})[0].texts).toEqual({ en: "Only usable…" });
  });
});

describe("readingOf", () => {
  const candidates = [{ card: { id: 1 } }, { card: { id: 2 } }] as never;
  it("sans carte reconnue, pas de lecture", () => {
    expect(readingOf({ candidates: [], printings: [], languageHint: "fr" }, 1234.5)).toBeNull();
  });
  it("garde les cartes dans l'ordre, l'extension et la langue", () => {
    const printings = [{ printing: { setCode: "5" }, reason: "copyright-year" }] as never;
    expect(readingOf({ candidates, printings, languageHint: "fr" }, 1234.5)).toEqual({
      cardIds: [1, 2],
      cardSetId: 5,
      setSure: true,
      languageCode: "FR",
      ms: 1235,
    });
  });
  it("une extension par défaut n'est pas sûre, une carte sans extension n'en a pas", () => {
    const printings = [{ printing: { setCode: "5" }, reason: "fallback" }] as never;
    expect(readingOf({ candidates, printings, languageHint: null }, 1234.5)).toMatchObject({ setSure: false, languageCode: null });
    expect(readingOf({ candidates, printings: [], languageHint: null }, 1234.5)).toMatchObject({ cardSetId: null, setSure: false });
  });
});

describe("le brouillon d'une carte à valider", () => {
  it("reprend l'extension et la langue lues", () => {
    expect(draftFor(card(), row(READING), ["EN", "FR"])).toEqual({ card: card(), languageCode: "EN", cardSetId: 5 });
    expect(doubtsOf(row(READING), card(), ["EN", "FR"])).toEqual([]);
  });
  it("retombe sur la dernière extension et le français pour une autre carte ou une langue inconnue", () => {
    const other = card({ id: 2, cardSetIds: [8], latestCardSetId: 8 });
    expect(draftFor(other, row({ ...READING, languageCode: "XX" }), ["EN"])).toMatchObject({ languageCode: "FR", cardSetId: 8 });
    expect(draftFor(card(), row({ ...READING, cardSetId: 99 }), ["EN"])).toMatchObject({ cardSetId: 6 });
    expect(draftFor(card(), row(null), ["EN"])).toMatchObject({ languageCode: "FR", cardSetId: 6 });
  });
  it("signale une extension ou une langue incertaine, sauf l'extension d'une carte qui n'en a qu'une", () => {
    const unsure = row({ ...READING, setSure: false, languageCode: null });
    expect(doubtsOf(unsure, card(), ["EN"])).toEqual(["extension", "langue"]);
    expect(doubtsOf(unsure, card({ cardSetIds: [5] }), ["EN"])).toEqual(["langue"]);
  });
  it("compte les écarts entre la proposition et la réponse", () => {
    const shown = draftFor(card(), row(READING), ["EN", "FR"]);
    const other = { card: card({ id: 2 }), languageCode: "FR", cardSetId: 8 };
    expect(differencesOf(shown, { ...shown })).toBe(0);
    expect(differencesOf(shown, { ...shown, languageCode: "FR" })).toBe(1);
    expect(differencesOf(shown, other)).toBe(3);
    // Rien n'était proposé : tout est à dire.
    expect(differencesOf(null, shown)).toBe(3);
  });
  it("compte les jours de garde entamés", () => {
    const day = 86_400_000;
    expect([0, day - 1, day, 6.5 * day, 8 * day].map((now) => daysLeft(0, 7 * day, now))).toEqual([7, 7, 6, 1, 0]);
  });
});

describe("ScanQueue", () => {
  const reader = (read: CardReader["read"]) => {
    const state = { closed: 0 };
    return { state, read, close: () => void (state.closed += 1) };
  };
  const statuses = async (db: ReturnType<typeof scansDbOf>) => (await listScans(db)).map((scan) => scan.status);

  it("lit les photos une à une avec un seul lecteur ; une photo illisible n'arrête pas les autres", async () => {
    const db = scansDbOf(freshDbName("queue"));
    for (const at of [1, 2, 3]) await addScan(db, new Blob(["x"]), undefined, { takenAt: at });
    let calls = 0;
    let opened = 0;
    const queue = new ScanQueue(db, async () => {
      opened += 1;
      return reader(async () => {
        calls += 1;
        if (calls === 2) throw new Error("illisible");
        return { reading: READING, preview: null };
      });
    });
    const states: string[] = [];
    const unsubscribe = queue.subscribe(() => states.push(queue.snapshot()));
    await queue.wake(); // pas encore ouverte
    expect(calls).toBe(0);
    queue.start();
    await expect.poll(() => queue.snapshot()).toBe("idle");
    await expect.poll(() => statuses(db)).toEqual(["read", "unread", "read"]);
    await expect.poll(() => states.at(-1)).toBe("idle");
    expect([opened, states[0]]).toEqual([1, "loading"]);
    unsubscribe();
    queue.close();
  });

  it("moteur injoignable : les photos attendent, et un nouvel essai les lit", async () => {
    const db = scansDbOf(freshDbName("queue"));
    await addScan(db, new Blob(["x"]));
    let fail = true;
    const queue = new ScanQueue(db, async () => {
      if (fail) throw new Error("hors ligne");
      return reader(async () => ({ reading: null, preview: null }));
    });
    queue.start();
    await expect.poll(() => queue.snapshot()).toBe("unavailable");
    expect(await statuses(db)).toEqual(["queued"]);
    fail = false;
    await expect.poll(async () => (await queue.wake(), queue.snapshot())).toBe("idle");
    expect(await statuses(db)).toEqual(["unread"]);
  });

  it("fermée pendant la lecture, laisse la photo à lire", async () => {
    const db = scansDbOf(freshDbName("queue"));
    await addScan(db, new Blob(["x"]));
    let stop = () => {};
    const open = reader(() => new Promise((_resolve, reject) => (stop = () => reject(new Error("arrêté")))));
    const queue = new ScanQueue(db, async () => open);
    queue.start();
    await expect.poll(() => queue.snapshot()).toBe("reading");
    queue.close();
    stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await statuses(db)).toEqual(["queued"]);
    expect(open.state.closed).toBe(1);
  });

  it("fermée pendant le chargement, referme le lecteur arrivé trop tard", async () => {
    const db = scansDbOf(freshDbName("queue"));
    await addScan(db, new Blob(["x"]));
    let arrive: (value: CardReader) => void = () => {};
    const late = reader(async () => ({ reading: null, preview: null }));
    const queue = new ScanQueue(db, () => new Promise((resolve) => (arrive = resolve)));
    queue.start();
    await expect.poll(() => queue.snapshot()).toBe("loading");
    queue.close();
    arrive(late);
    await expect.poll(() => late.state.closed).toBe(1);
    expect(await statuses(db)).toEqual(["queued"]);
  });
});
