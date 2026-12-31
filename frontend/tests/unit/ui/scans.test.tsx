import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardReader } from "../../../src/features/scan/scanClient";
import {
  PHOTO_RETENTION_MS,
  addScan,
  listScans,
  readStock,
  saveReading,
  scansDbOf,
  type ScanReading,
} from "../../../src/offline/vtes";
import { renderApp, setOnline } from "./harness";

/**
 * Lot 22 (bêta), l'écran « Lectures à valider » : le moteur de lecture et la caméra sont
 * remplacés, la base des scans, la file et la collection sont les vraies.
 */

const scan = vi.hoisted(() => ({
  open: vi.fn(),
  camera: {
    openCamera: vi.fn(),
    closeCamera: vi.fn(),
    createFrameGrabber: vi.fn(),
    importPhoto: vi.fn(),
    setZoom: vi.fn(),
    takePhoto: vi.fn(),
    tuneCamera: vi.fn(),
  },
}));
vi.mock("../../../src/features/scan/scanClient", () => ({ openCardReader: scan.open }));
vi.mock("../../../src/features/scan/camera", () => scan.camera);

const READING: ScanReading = { cardIds: [1, 2], cardSetId: 9, setSure: true, languageCode: "EN" };
// Celui de Node : jsdom ne sait ni lire le sien, ni le recopier dans IndexedDB.
const photo = () => new NodeBlob(["photo"]) as unknown as Blob;
/** Une table vide : aucune carte dans le cadre. */
const EMPTY_TABLE = { gray: new Uint8Array(240 * 320).fill(220), width: 240, height: 320, sharpness: 0 };

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
  const read: CardReader["read"] = async () => ({ reading: READING, preview: null });
  scan.open.mockResolvedValue({ read, close: () => {} });
  scan.camera.openCamera.mockResolvedValue({});
  scan.camera.tuneCamera.mockResolvedValue(null);
  scan.camera.takePhoto.mockImplementation(async () => photo());
  scan.camera.importPhoto.mockImplementation(async (file: File) => {
    if (file.name === "casse.jpg") throw new Error("illisible");
    return photo();
  });
  scan.camera.createFrameGrabber.mockReturnValue(async () => EMPTY_TABLE);
});
afterEach(() => vi.restoreAllMocks());

const HASH = "#/collection?rangement=a-valider";

async function open(options: Parameters<typeof renderApp>[0] = {}) {
  const app = await renderApp({ online: false, hash: HASH, catalog: true, ...options });
  const db = scansDbOf(app.runtime.db.name);
  await screen.findByTestId("scans-view");
  const stock = () => readStock(app.runtime.db, {});
  return { ...app, db, stock };
}

/** Un scan déjà lu, comme le laisse la file de lecture. */
async function seedRead(db: ReturnType<typeof scansDbOf>, reading: ScanReading | null = READING, takenAt = Date.now(), draw = 0.9) {
  await act(async () => {
    await saveReading(db, await addScan(db, photo(), undefined, { takenAt, draw }), reading);
  });
}

const importFiles = (...names: string[]) =>
  fireEvent.change(screen.getByTestId("scan-import"), { target: { files: names.map((name) => new File(["x"], name)) } });

describe("l'entrée dans la Collection", () => {
  it("propose le scan, puis dit combien de cartes attendent", async () => {
    const app = await renderApp({ online: false, hash: "#/collection", catalog: true });
    expect(await screen.findByTestId("scans-link")).toHaveTextContent("Scanner des cartesBêta");
    await seedRead(scansDbOf(app.runtime.db.name));
    await waitFor(() => expect(screen.getByTestId("scans-link")).toHaveTextContent("1 carte scannée à valider"));
    fireEvent.click(screen.getByTestId("stock-inventories-open"));
    await waitFor(() =>
      expect(screen.getByTestId("inventory-scans-row")).toHaveTextContent("Rangement fictif · 1 carte scannée"),
    );
    fireEvent.click(screen.getByTestId("inventory-scans-name"));
    expect(await screen.findByTestId("scans-view")).toBeInTheDocument();
    expect(window.location.hash).toBe(HASH);
  });
});

describe("la liste à valider", () => {
  it("des photos choisies se lisent ; confirmer ajoute la carte et supprime le scan", async () => {
    const { db, stock } = await open();
    expect(await screen.findByTestId("scans-empty")).toBeInTheDocument();
    importFiles("a.jpg");
    const item = await screen.findByTestId("scan-item");
    await waitFor(() => expect(item).toHaveAttribute("data-status", "read"));
    expect(await within(item).findByTestId("scan-name")).toHaveTextContent("Élan vital");
    expect(within(item).getByTestId("scan-details")).toHaveTextContent(/^EN · /);
    expect(within(item).queryByTestId("scan-doubt")).toBeNull();
    expect(item).toHaveTextContent("Photo gardée encore 7 jours");
    expect(within(item).getByTestId("scan-photo")).toHaveAttribute("src", "blob:photo");
    fireEvent.click(within(item).getByTestId("scan-confirm"));
    await screen.findByTestId("scans-empty");
    expect(await listScans(db)).toEqual([]);
    expect(await stock()).toEqual([
      expect.objectContaining({ cardId: 1, languageCode: "EN", cardSetId: 9, quantityOwned: 1 }),
    ]);
  });

  it("signale ce qui est incertain et le nombre de photos refusées", async () => {
    const { db } = await open();
    importFiles("casse.jpg");
    expect(await screen.findByText("1 photo n'a pas pu être ajoutée.")).toBeInTheDocument();
    importFiles("casse.jpg", "casse.jpg");
    expect(await screen.findByText("2 photos n'ont pas pu être ajoutées.")).toBeInTheDocument();
    await seedRead(db, { ...READING, languageCode: null });
    expect(await screen.findByTestId("scan-doubt")).toHaveTextContent("À vérifier : langue");
  });

  it("supprimer un scan n'ajoute rien", async () => {
    const { db, stock } = await open();
    await seedRead(db);
    fireEvent.click(await screen.findByTestId("scan-delete"));
    await screen.findByTestId("scans-empty");
    expect(await stock()).toEqual([]);
  });

  it("une confirmation refusée le dit et garde le scan", async () => {
    const { db, runtime } = await open();
    await seedRead(db);
    vi.spyOn(runtime.actions, "saveStock").mockRejectedValue(new Error("Stockage plein"));
    fireEvent.click(await screen.findByTestId("scan-confirm"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(await listScans(db)).toHaveLength(1);
  });

  it("moteur injoignable : le dit, garde la photo, et reprend au retour du réseau", async () => {
    scan.open.mockRejectedValueOnce(new Error("hors ligne")).mockRejectedValueOnce(new Error("hors ligne"));
    const { db } = await open();
    importFiles("a.jpg");
    const status = await screen.findByTestId("scan-queue-status");
    await waitFor(() => expect(screen.getByTestId("scan-queue-status")).toHaveAttribute("data-state", "unavailable"));
    expect(status).toBeDefined();
    expect(screen.getByTestId("scan-item")).toHaveTextContent("En attente de lecture…");
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(scan.open).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("scan-queue-status")).toHaveAttribute("data-state", "unavailable"));
    act(() => setOnline(true));
    await waitFor(() => expect(screen.getByTestId("scan-item")).toHaveAttribute("data-status", "read"));
    expect(await listScans(db)).toHaveLength(1);
  });

  it("montre la lecture en cours", async () => {
    let finish: (value: Awaited<ReturnType<CardReader["read"]>>) => void = () => {};
    scan.open.mockResolvedValue({ read: () => new Promise((resolve) => (finish = resolve)), close: () => {} });
    await open();
    importFiles("a.jpg", "b.jpg");
    await waitFor(() => expect(screen.getByTestId("scan-queue-status")).toHaveAttribute("data-state", "reading"));
    await waitFor(() =>
      expect(screen.getByTestId("scan-queue-status")).toHaveTextContent("Lecture en cours : 2 cartes restantes."),
    );
    act(() => finish({ reading: null, preview: null }));
    await waitFor(() => expect(screen.getByTestId("scan-queue-status")).toHaveTextContent("1 carte restante."));
  });

  it("sans catalogue, propose de le télécharger et laisse les photos en attente", async () => {
    await open({ catalog: false });
    importFiles("a.jpg");
    expect(await screen.findByTestId("scan-item")).toHaveAttribute("data-status", "queued");
    expect(screen.queryByTestId("scan-queue-status")).toBeNull();
    expect(scan.open).not.toHaveBeenCalled();
  });

  it("application ouverte, une photo de plus de sept jours s'en va dans l'heure ; la carte reconnue reste", async () => {
    const timers = vi.spyOn(window, "setInterval");
    const { db } = await open();
    await seedRead(db, READING, Date.now() - PHOTO_RETENTION_MS);
    const hourly = timers.mock.calls.find(([, delay]) => delay === 3_600_000)?.[0] as () => void;
    act(() => hourly());
    expect(await screen.findByText("Photo supprimée")).toBeInTheDocument();
    expect(await screen.findByTestId("scan-confirm")).toBeInTheDocument();
  });
});

describe("la correction", () => {
  it("change la carte, la langue et le nombre, puis supprime le scan", async () => {
    const { db, stock } = await open();
    await seedRead(db);
    fireEvent.click(await screen.findByTestId("scan-correct"));
    const sheet = await screen.findByTestId("scan-correction");
    expect(within(sheet).getByTestId("scan-photo")).toBeInTheDocument();
    fireEvent.click(await within(sheet).findByRole("radio", { name: "EN" }));
    fireEvent.click(await within(sheet).findByRole("radio", { name: "Œuvre" }));
    expect(within(sheet).getByTestId("scan-chosen")).toHaveTextContent("Carte : Œuvre");
    fireEvent.change(within(sheet).getByTestId("scan-card-set"), { target: { value: "9" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Ajouter : Exemplaires" }));
    fireEvent.click(within(sheet).getByTestId("scan-correction-save"));
    await screen.findByTestId("scans-empty");
    await waitFor(() => expect(screen.queryByTestId("scan-correction")).toBeNull());
    expect(await stock()).toEqual([expect.objectContaining({ cardId: 2, languageCode: "EN", quantityOwned: 2 })]);
  });

  it("une carte non reconnue se choisit à la main ; sans choix ou sans exemplaire, rien ne part", async () => {
    const { db, stock } = await open();
    await seedRead(db, null);
    expect(await screen.findByText("Carte non reconnue")).toBeInTheDocument();
    expect(screen.queryByTestId("scan-confirm")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choisir la carte" }));
    const sheet = await screen.findByTestId("scan-correction");
    const save = within(sheet).getByTestId("scan-correction-save");
    fireEvent.click(save);
    expect(await within(sheet).findByTestId("scan-correction-error")).toHaveTextContent("Choisissez une carte.");
    fireEvent.change(within(sheet).getByRole("searchbox"), { target: { value: "theo" } });
    fireEvent.click(await within(sheet).findByRole("button", { name: /Theo Bell/ }));
    expect(within(sheet).queryByTestId("scan-correction-error")).toBeNull();
    const quantity = within(sheet).getByRole("spinbutton");
    fireEvent.change(quantity, { target: { value: "0" } });
    fireEvent.click(save);
    expect(await within(sheet).findByTestId("scan-correction-error")).toHaveTextContent("au moins un exemplaire");
    fireEvent.change(quantity, { target: { value: "3" } });
    fireEvent.click(save);
    await screen.findByTestId("scans-empty");
    expect(await stock()).toEqual([expect.objectContaining({ cardId: 3, languageCode: "FR", quantityOwned: 3 })]);
  });

  it("sans photo, le dit à sa place", async () => {
    const { db } = await open();
    await seedRead(db);
    const [row] = await listScans(db);
    await act(() => db.scans.put({ ...row, photo: null }));
    expect(await screen.findByText("Photo supprimée")).toBeInTheDocument();
    expect(screen.getByTestId("scan-item")).not.toHaveTextContent("Photo gardée");
  });
});

describe("la prise de vue", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, value: 1080 });
  });

  it("guide, règle le zoom, photographie à la main et compte ; Terminer éteint la caméra", async () => {
    scan.camera.tuneCamera.mockResolvedValue({ min: 1, max: 2.5, step: 0.1, value: 2 });
    const { db } = await open();
    fireEvent.click(screen.getByTestId("scan-start"));
    const camera = await screen.findByTestId("scan-camera");
    const zoom = await within(camera).findByRole("slider", { name: "Zoom 2.0×" });
    fireEvent.change(zoom, { target: { value: "1.5" } });
    expect(scan.camera.setZoom).toHaveBeenCalledWith({}, 1.5);
    await waitFor(() => expect(camera.querySelector("svg rect")).not.toBeNull());
    expect(within(camera).getByTestId("scan-camera-hint")).toHaveTextContent("Placez la carte dans le cadre.");
    expect(within(camera).getByTestId("scan-camera-done")).toHaveTextContent("Terminer");
    fireEvent.click(within(camera).getByTestId("scan-camera-shoot"));
    await waitFor(() => expect(within(camera).getByTestId("scan-camera-done")).toHaveTextContent("Terminer (1 carte)"));
    fireEvent.click(within(camera).getByTestId("scan-camera-done"));
    expect(scan.camera.closeCamera).toHaveBeenCalledWith({});
    expect(await listScans(db)).toHaveLength(1);
  });

  it("caméra refusée : le dit et rappelle les photos", async () => {
    scan.camera.openCamera.mockRejectedValue(new DOMException("non", "NotAllowedError"));
    await open();
    fireEvent.click(screen.getByTestId("scan-start"));
    expect(await screen.findByTestId("scan-camera-error")).toHaveTextContent("choisissez des photos");
  });

  it("photo impossible à garder : le dit", async () => {
    scan.camera.takePhoto.mockRejectedValue(new Error("plein"));
    await open();
    fireEvent.click(screen.getByTestId("scan-start"));
    await screen.findByTestId("scan-camera");
    fireEvent.click(screen.getByTestId("scan-camera-shoot"));
    expect(await screen.findByTestId("scan-camera-error")).toHaveTextContent("n'a pas pu être gardée");
  });

  it("fermée avant l'accord, ou application masquée : la caméra ne reste pas allumée", async () => {
    let grant: (stream: object) => void = () => {};
    scan.camera.openCamera.mockReturnValue(new Promise((resolve) => (grant = resolve)));
    await open();
    fireEvent.click(screen.getByTestId("scan-start"));
    await screen.findByTestId("scan-camera");
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.getByTestId("scan-camera")).toBeInTheDocument();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.queryByTestId("scan-camera")).toBeNull();
    const late = {};
    await act(async () => grant(late));
    expect(scan.camera.closeCamera).toHaveBeenCalledWith(late);
  });
});

describe("aider à améliorer la lecture", () => {
  type Sent = { outcome: string; contact: boolean; photo: string; reading: unknown };
  /** Ouvre l'écran en ligne, avec un scan tiré au sort, et garde ce qui part à l'étude. */
  async function openDrawn(reading: ScanReading | null) {
    const sent: Sent[] = [];
    const app = await open({
      online: true,
      configure: (ui) => {
        ui.study = async (request) => void sent.push((await request.json()) as Sent);
      },
    });
    await seedRead(app.db, reading, Date.now(), 0.1);
    return { ...app, sent };
  }
  const correctTo = async (card: RegExp, term: string) => {
    fireEvent.click(await screen.findByTestId("scan-correct"));
    const sheet = await screen.findByTestId("scan-correction");
    fireEvent.change(within(sheet).getByRole("searchbox"), { target: { value: term } });
    fireEvent.click(await within(sheet).findByRole("button", { name: card }));
    fireEvent.click(within(sheet).getByTestId("scan-correction-save"));
  };

  it("est activé d'office, dit ce qui part, et envoie une photo validée tirée au sort", async () => {
    const { sent } = await openDrawn(READING);
    expect(screen.getByTestId("scan-sharing")).toBeChecked();
    expect(screen.getByRole("switch", { name: /gardée sur le serveur jusqu'à la fin de l'étude/ })).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId("scan-confirm"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ outcome: "validated", contact: false, photo: btoa("photo") });
  });

  it("coupé, rien ne part", async () => {
    const { db, sent } = await openDrawn(READING);
    fireEvent.click(screen.getByTestId("scan-sharing"));
    await waitFor(() => expect(screen.getByTestId("scan-sharing")).not.toBeChecked());
    fireEvent.click(await screen.findByTestId("scan-confirm"));
    await screen.findByTestId("scans-empty");
    expect(await db.contributions.count()).toBe(0);
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByTestId("scan-sharing"));
    await waitFor(() => expect(screen.getByTestId("scan-sharing")).toBeChecked());
  });

  it.each([
    ["scan-contact-yes", true],
    ["scan-contact-no", false],
  ])("rien de juste dans la lecture : demande s'il faut joindre le compte (%s)", async (button, contact) => {
    const { sent } = await openDrawn(null);
    await correctTo(/Theo Bell/, "theo");
    expect(await screen.findByTestId("scan-contact")).toHaveTextContent("votre adresse e-mail");
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByTestId(button));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ outcome: "corrected", contact });
  });

  it("fermer la question revient à la correction sans rien enregistrer", async () => {
    const { db, stock } = await openDrawn(null);
    await correctTo(/Theo Bell/, "theo");
    const question = await screen.findByTestId("scan-contact");
    fireEvent.click(within(question).getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(screen.queryByTestId("scan-contact")).toBeNull());
    expect(await listScans(db)).toHaveLength(1);
    expect(await stock()).toEqual([]);
  });

  it("une photo non tirée ne pose pas la question", async () => {
    const { db } = await open();
    await seedRead(db, null);
    await correctTo(/Theo Bell/, "theo");
    await screen.findByTestId("scans-empty");
    expect(screen.queryByTestId("scan-contact")).toBeNull();
    expect(await db.contributions.count()).toBe(0);
  });

  it("hors ligne, la photo attend le réseau, puis un nouvel essai tous les quarts d'heure", async () => {
    const timers = vi.spyOn(window, "setInterval");
    let status = 503;
    const { db } = await open({
      configure: (ui) => {
        ui.study = () => new Response(null, { status });
      },
    });
    await seedRead(db, READING, Date.now(), 0.1);
    fireEvent.click(await screen.findByTestId("scan-confirm"));
    await screen.findByTestId("scans-empty");
    expect(await db.contributions.count()).toBe(1);
    act(() => setOnline(true));
    await waitFor(() => expect(timers.mock.calls.some(([, delay]) => delay === 900_000)).toBe(true));
    const retry = timers.mock.calls.find(([, delay]) => delay === 900_000)?.[0] as () => void;
    status = 204;
    await waitFor(async () => {
      act(() => retry());
      expect(await db.contributions.count()).toBe(0);
    });
  });
});
