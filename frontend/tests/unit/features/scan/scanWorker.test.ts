import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recognize } from "../../../../src/features/scan/recognize";
import { openCardReader } from "../../../../src/features/scan/scanClient";
import { createScanHandler, type ScanRequest, type ScanResponse } from "../../../../src/features/scan/scanProtocol";
import type { AppScanCard } from "../../../../src/features/scan/scanCatalog";

/**
 * La chaîne de lecture sans navigateur : Tesseract.js et les canvas sont
 * remplacés, le rapprochement avec le catalogue est le vrai. Le moteur lui-même
 * tourne dans `tests/e2e-real/lot22-scan.spec.ts`.
 */

const tesseract = vi.hoisted(() => ({
  text: "",
  createWorker: vi.fn(),
  terminate: vi.fn(async () => {}),
}));
vi.mock("tesseract.js", () => ({ createWorker: tesseract.createWorker, OEM: { LSTM_ONLY: 1 } }));

const CARDS: AppScanCard[] = [
  {
    id: 7,
    veknId: 100119,
    name: "Awe",
    kind: "library",
    group: null,
    advanced: false,
    translatedNames: {},
    texts: { en: "Only usable during the polling step of a political action. This vampire gets +X+1 votes." },
    printings: [{ setCode: "5", setName: "Sabbat", company: "", dates: ["1996-10-28"] }],
  },
];

const AWE = "Awe\n\n Only usable during the polling step of a political action. \nThis vampire gets +X+1 votes.";
const close = vi.fn();
let bitmapSize = { width: 60, height: 80 };

beforeEach(() => {
  close.mockClear();
  bitmapSize = { width: 60, height: 80 };
  tesseract.text = AWE;
  tesseract.createWorker.mockResolvedValue({
    recognize: async () => ({ data: { text: tesseract.text } }),
    terminate: tesseract.terminate,
  });
  vi.stubGlobal("createImageBitmap", async () => ({ ...bitmapSize, close }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        const { width, height } = this;
        return {
          drawImage() {},
          getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4).fill(200) }),
        };
      }
      convertToBlob = async () => new Blob([`${this.width}x${this.height}`]);
    },
  );
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ 100119: { fr: "Texte" } })));
});
afterEach(() => vi.unstubAllGlobals());

const photo = new Blob(["photo"]);
const init: ScanRequest = { id: 0, type: "init", cards: CARDS, base: "http://app.test/assets/ocr/x" };

describe("createScanHandler", () => {
  it("prépare le moteur avec les fichiers de l'application, puis lit une photo", async () => {
    const handle = createScanHandler();
    expect(await handle(init)).toEqual({ id: 0, ok: true, value: null });
    expect(tesseract.createWorker).toHaveBeenCalledWith(["eng", "fra"], 1, {
      workerPath: "http://app.test/assets/ocr/x/worker.min.js",
      workerBlobURL: false,
      corePath: "http://app.test/assets/ocr/x",
      langPath: "http://app.test/assets/ocr/x",
      cacheMethod: "none",
    });
    expect(await handle({ id: 1, type: "read", photo })).toEqual({
      id: 1,
      ok: true,
      value: { reading: expect.objectContaining({ cardIds: [7], cardSetId: 5, setSure: true }), preview: null },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("une grande photo reconnue rend une version allégée ; non reconnue, elle n'en rend pas", async () => {
    bitmapSize = { width: 1200, height: 1600 };
    const handle = createScanHandler();
    await handle(init);
    const read = await handle({ id: 1, type: "read", photo });
    expect(read.ok && (await read.value?.preview?.text())).toBe("900x1200");
    tesseract.text = "";
    expect(await handle({ id: 2, type: "read", photo })).toEqual({ id: 2, ok: true, value: { reading: null, preview: null } });
  });

  it("signale l'échec : lecture avant préparation, textes ou moteur injoignables", async () => {
    expect(await createScanHandler()({ id: 3, type: "read", photo })).toEqual({ id: 3, ok: false });
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    expect(await createScanHandler()(init)).toEqual({ id: 0, ok: false });
  });
});

it("le moteur s'arrête à la demande ; sans canvas, la photo est refusée et libérée", async () => {
  const { createOcrEngine } = await import("../../../../src/features/scan/ocrEngine");
  const engine = await createOcrEngine("/ocr");
  await engine.terminate();
  expect(tesseract.terminate).toHaveBeenCalled();
  vi.stubGlobal("OffscreenCanvas", class { getContext = () => null; });
  await expect(recognize(photo, engine, {} as never)).rejects.toThrow("Canvas indisponible.");
  expect(close).toHaveBeenCalled();
});

it("le worker répond à chaque message par le gestionnaire", async () => {
  const listeners: Array<(event: { data: ScanRequest }) => void> = [];
  const postMessage = vi.fn();
  vi.stubGlobal("self", { addEventListener: (_type: string, listener: never) => listeners.push(listener), postMessage });
  await import("../../../../src/features/scan/scan.worker");
  listeners[0]({ data: { id: 4, type: "read", photo } });
  await expect.poll(() => postMessage.mock.calls).toEqual([[{ id: 4, ok: false }]]);
});

describe("openCardReader", () => {
  class FakeWorker extends EventTarget {
    terminate = vi.fn();
    constructor(private readonly answer: (request: ScanRequest) => ScanResponse | null) {
      super();
    }
    postMessage(request: ScanRequest) {
      const data = this.answer(request);
      if (data) queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data })));
    }
  }
  const spawn = (worker: FakeWorker) => () => worker as unknown as Worker;

  it("prépare le worker, puis associe chaque réponse à sa demande", async () => {
    const worker = new FakeWorker(({ id, type }) =>
      type === "init" ? { id, ok: true, value: null } : id === 1 ? { id, ok: true, value: null } : { id, ok: false },
    );
    const reader = await openCardReader(CARDS, spawn(worker));
    expect(await reader.read(photo)).toEqual({ reading: null, preview: null });
    await expect(reader.read(photo)).rejects.toThrow("Lecture impossible.");
  });

  it("préparation refusée : le worker est arrêté", async () => {
    const worker = new FakeWorker(({ id }) => ({ id, ok: false }));
    await expect(openCardReader(CARDS, spawn(worker))).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("fermer ou perdre le worker rejette la lecture en cours", async () => {
    const worker = new FakeWorker(({ id, type }) => (type === "init" ? { id, ok: true, value: null } : null));
    const reader = await openCardReader(CARDS, spawn(worker));
    const lost = reader.read(photo);
    worker.dispatchEvent(new Event("error"));
    await expect(lost).rejects.toThrow("arrêté");
    const closed = reader.read(photo);
    reader.close();
    await expect(closed).rejects.toThrow("arrêté");
  });

  it("sans fabrique, démarre le worker de l'application", async () => {
    const created: unknown[] = [];
    vi.stubGlobal(
      "Worker",
      class extends FakeWorker {
        constructor(url: URL, options: unknown) {
          super(({ id }) => ({ id, ok: true, value: null }));
          created.push([url.pathname.endsWith("scan.worker.ts"), options]);
        }
      },
    );
    await openCardReader(CARDS);
    expect(created).toEqual([[true, { type: "module" }]]);
  });
});
