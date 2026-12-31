import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../../../src/api-client/schema.d.ts";
import { scansDbOf } from "../../../src/offline/vtes";
import { renderApp, type AppOptions, type UiServer } from "./harness";

/** Lot 22 : l'écran « Étude du scan », sur les réponses simulées de `/etude`. */

type StudyPhoto = components["schemas"]["StudyPhotoRead"];

// Le `Blob` de jsdom ne se lit ni ne se recopie dans IndexedDB : celui de Node prend sa
// place avant le chargement de Dexie, qui retient les types qu'il sait recopier.
await vi.hoisted(async () => {
  globalThis.Blob = (await import("node:buffer")).Blob as unknown as typeof Blob;
});

const camera = vi.hoisted(() => ({
  openCamera: vi.fn(),
  closeCamera: vi.fn(),
  createFrameGrabber: vi.fn(),
  importPhoto: vi.fn(),
  setZoom: vi.fn(),
  takePhoto: vi.fn(),
  tuneCamera: vi.fn(),
}));
vi.mock("../../../src/features/scan/camera", () => camera);

const photo = (over: Partial<StudyPhoto> = {}): StudyPhoto => ({
  id: "0f8f8b8e-1111-4222-8333-444444444444",
  source: "study",
  beta: false,
  card_id: 1,
  card_name: "Élan vital",
  card_set_id: 9,
  language_code: "FR",
  conditions: ["glare"],
  note: "de nuit",
  outcome: null,
  reading: null,
  read_ms: null,
  capture: "auto",
  zoom: 2,
  straightened: null,
  device: "Pixel 8",
  browser: "Chrome 143",
  person: null,
  created_at: "2026-12-31T00:00:00Z",
  ...over,
});
const GIVEN = photo({
  id: "0f8f8b8e-1111-4222-8333-555555555555",
  source: "user-submitted",
  beta: true,
  card_set_id: null,
  language_code: null,
  conditions: [],
  note: "",
  outcome: "corrected",
  reading: { card_id: 2, card_name: "Œuvre", card_set_id: null, language_code: null },
  read_ms: 2400,
  person: { username: "lea-v", email: "lea@example.org" },
});
const BENCHES = [
  { name: "fr", label: "Français", description: "Cartes françaises.", count: 12, target: 40, user_submitted: 3 },
  { name: "users", label: "Utilisateurs", description: "Scans donnés.", count: 3, target: 100, user_submitted: 3 },
];

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
  camera.importPhoto.mockImplementation(async (file: File) => {
    if (file.name === "casse.jpg") throw new Error("illisible");
    return new Blob(["photo"]);
  });
});

const account = (role: "user" | "tester" | "admin") => ({ id: 1, email: "lea@example.org", username: "lea-v", role });

/** Le serveur garde ses photos et ce qu'on lui envoie. */
async function open(role: "user" | "tester" | "admin", photos: StudyPhoto[], options: AppOptions = {}) {
  const state = { photos, calls: [] as Array<{ call: string; body: unknown }>, fail: null as Response | null };
  const app = await renderApp({
    hash: "#/etude",
    catalog: true,
    account: account(role),
    configure: (ui) => {
      ui.study = async (request, url) => {
        if (state.fail) return state.fail.clone();
        if (url.pathname === "/etude/bancs") return BENCHES;
        if (request.method === "GET") {
          const source = url.searchParams.get("source");
          const kept = state.photos.filter((row) => !source || row.source === source);
          const offset = Number(url.searchParams.get("offset"));
          return { items: kept.slice(offset, offset + 20), total: kept.length };
        }
        const id = url.pathname.split("/").at(-1);
        const text = await request.text();
        const body = text ? JSON.parse(text) : null;
        state.calls.push({ call: `${request.method} ${id}`, body });
        if (request.method === "DELETE") {
          state.photos = state.photos.filter((row) => row.id !== id);
          return undefined;
        }
        return photo({ id });
      };
    },
    ...options,
  });
  await screen.findByTestId("study-page");
  return { ...app, state };
}

describe("l'accès", () => {
  it("un compte ordinaire n'y voit rien, et son écran Compte n'en parle pas", async () => {
    const { ui } = await open("user", []);
    expect(await screen.findByTestId("study-forbidden")).toBeInTheDocument();
    expect(ui.requests.some(({ path }) => path.startsWith("/etude"))).toBe(false);
    act(() => void (window.location.hash = "#/compte"));
    await screen.findByTestId("account-page");
    expect(screen.queryByTestId("account-study-row")).toBeNull();
  });

  it("un rôle donné depuis la connexion se voit sans se reconnecter, et celui d'un autre compte est ignoré", async () => {
    const answer = (id: number) => (ui: UiServer) => {
      ui.account.failures.set("GET /moi", { status: 200, body: { ...account("tester"), id } });
      ui.study = async (_, url) => (url.pathname === "/etude/bancs" ? BENCHES : { items: [], total: 0 });
    };
    const other = await renderApp({ hash: "#/etude", account: account("user"), configure: answer(2) });
    await waitFor(() => expect(other.ui.requests.some(({ path }) => path === "/moi")).toBe(true));
    expect(await screen.findByTestId("study-forbidden")).toBeInTheDocument();
    cleanup();
    await renderApp({ hash: "#/etude", account: account("user"), configure: answer(1) });
    expect(await screen.findByTestId("study-benches")).toBeInTheDocument();
  });

  it("un testeur y va par son écran Compte", async () => {
    await renderApp({ hash: "#/compte", account: account("tester") });
    expect(await screen.findByTestId("account-role")).toHaveTextContent("Testeur");
    fireEvent.click(await screen.findByTestId("account-study-row"));
    expect(await screen.findByTestId("study-page")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/etude");
  });
});

describe("les photos envoyées", () => {
  it("montre l'image, l'étiquette, la prise et l'avancement des bancs", async () => {
    await open("tester", [photo()]);
    const item = await screen.findByTestId("study-photo");
    expect(within(item).getByAltText("Photo de Élan vital")).toHaveAttribute(
      "src",
      expect.stringContaining("/etude/photos/0f8f8b8e-1111-4222-8333-444444444444/image"),
    );
    for (const text of ["FR · ", "Reflet", "de nuit", "déclenchement automatique · zoom 2× · Pixel 8 · Chrome 143", "31/12/2026"]) {
      expect(item).toHaveTextContent(text);
    }
    expect(screen.queryByTestId("study-source")).toBeNull();
    const benches = screen.getByTestId("study-benches");
    expect(benches).toHaveTextContent("12 / 40, dont 3 d'utilisateurs");
    expect(benches).toHaveTextContent("3 / 100Scans donnés.");
  });

  it("un administrateur filtre par provenance, et voit la lecture et la personne à recontacter", async () => {
    await open("admin", [photo(), GIVEN, { ...GIVEN, id: "x", outcome: "validated", person: null }]);
    await waitFor(() => expect(screen.getAllByTestId("study-photo")).toHaveLength(3));
    fireEvent.change(screen.getByTestId("study-source"), { target: { value: "user-submitted" } });
    await waitFor(() => expect(screen.getAllByTestId("study-photo")).toHaveLength(2));
    const [corrected, validated] = screen.getAllByTestId("study-photo");
    expect(within(corrected).getByTestId("study-reading")).toHaveTextContent(
      "Lecture corrigée ; proposé : Œuvre · langue non lue · extension inconnue",
    );
    expect(corrected).toHaveTextContent("lue en 2,4 s");
    expect(within(corrected).getByTestId("study-person")).toHaveTextContent("lea-v (lea@example.org)");
    expect(within(validated).getByTestId("study-reading")).toHaveTextContent(/^Lecture validée$/);
    expect(within(validated).queryByTestId("study-person")).toBeNull();
  });

  it("affiche la suite à la demande", async () => {
    await open("tester", Array.from({ length: 21 }, (_, index) => photo({ id: `p${index}` })));
    await waitFor(() => expect(screen.getAllByTestId("study-photo")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("study-more"));
    await waitFor(() => expect(screen.getAllByTestId("study-photo")).toHaveLength(21));
    expect(screen.queryByTestId("study-more")).toBeNull();
  });

  it("corrige une étiquette", async () => {
    const { state } = await open("tester", [photo()]);
    fireEvent.click(await screen.findByTestId("study-edit"));
    const sheet = await screen.findByTestId("study-label");
    expect(await within(sheet).findByText("Carte : Élan vital")).toBeInTheDocument();
    fireEvent.change(within(sheet).getByTestId("study-set"), { target: { value: "" } });
    fireEvent.change(within(sheet).getByTestId("study-language"), { target: { value: "" } });
    fireEvent.click(within(sheet).getByRole("checkbox", { name: "Reflet" }));
    fireEvent.click(within(sheet).getByRole("checkbox", { name: "Floue" }));
    fireEvent.change(within(sheet).getByLabelText("Note"), { target: { value: "" } });
    fireEvent.click(within(sheet).getByTestId("study-label-save"));
    await waitFor(() => expect(screen.queryByTestId("study-label")).toBeNull());
    expect(state.calls).toEqual([
      {
        call: "PATCH 0f8f8b8e-1111-4222-8333-444444444444",
        body: { card_id: 1, card_set_id: null, language_code: null, conditions: ["blur"], note: "" },
      },
    ]);
  });

  it("supprime en deux appuis, et dit un refus", async () => {
    const { state } = await open("tester", [photo()]);
    fireEvent.click(await screen.findByTestId("study-delete"));
    expect(state.calls).toEqual([]);
    state.fail = new Response(JSON.stringify({ detail: "Photo introuvable." }), { status: 404 });
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la suppression" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Photo introuvable.");
    state.fail = null;
    fireEvent.click(screen.getByTestId("study-delete"));
    await waitFor(() => expect(screen.queryByTestId("study-photo")).toBeNull());
  });

  it.each([
    [401, "Votre session a expiré"],
    [403, "Réservé."],
  ])("liste refusée (%s) : le dit, et réessaie", async (status, message) => {
    const { state } = await open("tester", [photo()], {});
    state.fail = new Response(JSON.stringify({ detail: "Réservé." }), { status });
    act(() => void (window.location.hash = "#/compte"));
    await screen.findByTestId("account-page");
    act(() => void (window.location.hash = "#/etude"));
    expect(await screen.findByTestId("study-error")).toHaveTextContent(message);
    state.fail = null;
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByTestId("study-photo")).toBeInTheDocument();
    expect(screen.queryByTestId("study-error")).toBeNull();
  });

  it("serveur injoignable : le dit", async () => {
    await renderApp({
      hash: "#/etude",
      account: account("tester"),
      configure: (ui) => {
        ui.study = () => Promise.reject(new TypeError("Failed to fetch"));
      },
    });
    expect(await screen.findByTestId("study-error")).toHaveTextContent("Le serveur est injoignable");
  });
});

describe("ajouter des photos", () => {
  const importFiles = (...names: string[]) =>
    fireEvent.change(screen.getByTestId("study-import"), {
      target: { files: names.map((name) => new File(["x"], name)) },
    });

  it("une photo choisie attend son étiquette sur l'appareil, puis part", async () => {
    const { runtime, state } = await open("tester", []);
    const db = scansDbOf(runtime.db.name);
    importFiles("a.jpg", "casse.jpg");
    expect(await screen.findByText("1 photo n'a pas pu être ajoutée.")).toBeInTheDocument();
    expect(screen.getByTestId("study-drafts-count")).toHaveTextContent("1 photo à étiqueter, sur cet appareil");
    const [draft] = await db.studyDrafts.toArray();
    // Elle ne passe pas par les lectures à valider.
    expect(await db.scans.count()).toBe(0);

    fireEvent.click(screen.getByTestId("study-draft"));
    const sheet = await screen.findByTestId("study-label");
    fireEvent.click(within(sheet).getByTestId("study-label-save"));
    expect(await within(sheet).findByTestId("study-label-error")).toHaveTextContent("Choisissez une carte.");
    fireEvent.change(within(sheet).getByRole("searchbox"), { target: { value: "theo" } });
    fireEvent.click(await within(sheet).findByRole("button", { name: /Theo Bell/ }));
    fireEvent.change(within(sheet).getByTestId("study-language"), { target: { value: "EN" } });
    fireEvent.click(within(sheet).getByTestId("study-label-save"));
    await waitFor(() => expect(screen.queryByTestId("study-label")).toBeNull());
    expect(state.calls).toEqual([
      {
        call: `PUT ${draft.id}`,
        body: expect.objectContaining({
          card_id: 3,
          language_code: "EN",
          conditions: [],
          note: "",
          capture: "gallery",
          photo: btoa("photo"),
        }),
      },
    ]);
    expect(await db.studyDrafts.count()).toBe(0);
  });

  it("un envoi refusé garde la photo et le dit", async () => {
    const { runtime, state } = await open("tester", []);
    importFiles("a.jpg");
    fireEvent.click(await screen.findByTestId("study-draft"));
    const sheet = await screen.findByTestId("study-label");
    fireEvent.change(within(sheet).getByRole("searchbox"), { target: { value: "theo" } });
    fireEvent.click(await within(sheet).findByRole("button", { name: /Theo Bell/ }));
    state.fail = new Response(JSON.stringify({ detail: "Plus de place." }), { status: 507 });
    fireEvent.click(within(sheet).getByTestId("study-label-save"));
    expect(await within(sheet).findByTestId("study-label-error")).toHaveTextContent("Plus de place.");
    expect(await scansDbOf(runtime.db.name).studyDrafts.count()).toBe(1);
  });

  it("la caméra du scan sert aussi, et une photo ratée se supprime", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, value: 1080 });
    camera.openCamera.mockResolvedValue({});
    camera.tuneCamera.mockResolvedValue({ min: 1, max: 2, step: 0.1, value: 1.5 });
    camera.takePhoto.mockImplementation(async () => new Blob(["prise"]));
    camera.createFrameGrabber.mockReturnValue(async () => ({
      gray: new Uint8Array(240 * 320).fill(220),
      width: 240,
      height: 320,
      sharpness: 0,
    }));
    const { runtime } = await open("tester", []);
    fireEvent.click(await screen.findByTestId("study-shoot"));
    await screen.findByRole("slider", { name: "Zoom 1.5×" });
    fireEvent.click(await screen.findByTestId("scan-camera-shoot"));
    await waitFor(() => expect(screen.getByTestId("scan-camera-done")).toHaveTextContent("1 carte"));
    fireEvent.click(screen.getByTestId("scan-camera-done"));
    const [draft] = await scansDbOf(runtime.db.name).studyDrafts.toArray();
    expect(draft.shot).toEqual({ capture: "shutter", zoom: 1.5 });
    const list = (await screen.findByTestId("study-draft")).closest("li") as HTMLElement;
    fireEvent.click(within(list).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(screen.queryByTestId("study-draft")).toBeNull());
  });
});
