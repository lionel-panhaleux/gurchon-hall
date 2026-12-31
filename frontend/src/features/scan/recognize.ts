import { cardImage, photoImage, scanCard, toBmp, toGray } from "gurchon-card-scan";
import type { CardIndex, OcrEngine } from "gurchon-card-scan";
import type { ScanReading } from "../../offline/vtes";
import { readingOf } from "./scanReading";

/** Petit côté de la photo gardée une fois la carte reconnue : assez pour vérifier. */
const PREVIEW_SIDE = 900;

function draw(bitmap: ImageBitmap, scale: number): { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D } {
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas indisponible.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

/**
 * Lit une photo : la carte est localisée, remise à plat, lue, puis rapprochée du
 * catalogue. Rend la lecture et une photo allégée. Tourne dans le worker.
 */
export async function recognize(
  photo: Blob,
  engine: OcrEngine,
  index: CardIndex,
): Promise<{ reading: ScanReading | null; preview: Blob | null }> {
  const started = performance.now();
  const bitmap = await createImageBitmap(photo, { imageOrientation: "from-image" });
  try {
    const { canvas, context } = draw(bitmap, 1);
    const { width, height } = canvas;
    const image = { width, height, data: toGray(context.getImageData(0, 0, width, height).data) };
    const flat = cardImage(image);
    const result = await scanCard(toBmp(photoImage(image)), engine, index, flat ? { card: toBmp(flat) } : {});
    const reading = readingOf(result, performance.now() - started);
    const scale = PREVIEW_SIDE / Math.min(width, height);
    const preview =
      reading && scale < 1 ? await draw(bitmap, scale).canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 }) : null;
    return { reading, preview };
  } finally {
    bitmap.close();
  }
}
