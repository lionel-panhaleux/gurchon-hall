import { guideRect, sharpnessOf, toGray } from "gurchon-card-scan";
import type { AimFrame } from "./aim";

/** Grand côté de l'image analysée par la visée. */
const ANALYSIS_SIDE = 320;
/** Le morceau lu en pleine résolution pour juger la netteté, en pixels de la vidéo. */
const DETAIL = { width: 480, height: 320 };
/** Sa hauteur dans le cadre : le texte de la carte, plus parlant que l'illustration. */
const TEXT_AT = 0.72;
/** Petit côté d'une photo gardée : la lecture n'en tire rien de plus au-delà. */
const PHOTO_SIDE = 1600;
/** De près, les bords de la carte sont flous et bombés : on zoome pour s'éloigner. */
const DEFAULT_ZOOM = 2;
const MAX_ZOOM = 2.5;

type ZoomCapabilities = MediaTrackCapabilities & {
  zoom?: { min: number; max: number; step?: number };
  focusMode?: string[];
};

export interface ZoomRange {
  min: number;
  max: number;
  step: number;
  value: number;
}

export function openCamera(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } },
  });
}

export function closeCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

/** Un réglage refusé laisse la caméra telle quelle. */
async function adjust(stream: MediaStream, setting: object): Promise<void> {
  await stream
    .getVideoTracks()[0]
    ?.applyConstraints({ advanced: [setting] })
    .catch(() => {});
}

export const setZoom = (stream: MediaStream, zoom: number) => adjust(stream, { zoom });

/** Mise au point continue, puis zoom de départ ; rend sa plage, nulle si l'appareil n'en a pas. */
export async function tuneCamera(stream: MediaStream): Promise<ZoomRange | null> {
  const can = (stream.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as ZoomCapabilities;
  if (can.focusMode?.includes("continuous")) await adjust(stream, { focusMode: "continuous" });
  if (!can.zoom) return null;
  const min = Math.max(can.zoom.min, 1);
  const max = Math.min(can.zoom.max, MAX_ZOOM);
  if (max <= min) return null;
  const value = Math.min(Math.max(DEFAULT_ZOOM, min), max);
  await setZoom(stream, value);
  return { min, max, step: can.zoom.step || 0.1, value };
}

function canvasOf(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas indisponible.");
  return context;
}

/** Lit la vidéo pour la visée, en réutilisant ses canvas d'une image à l'autre. */
export function createFrameGrabber(video: HTMLVideoElement): () => Promise<AimFrame> {
  const detail = canvasOf(DETAIL.width, DETAIL.height);
  let small: CanvasRenderingContext2D | null = null;

  /** Le texte de la carte, sans réduction : réduit, un léger flou ne se voit plus. */
  const sharpness = (): number => {
    const { width, height } = DETAIL;
    const rect = guideRect(video.videoWidth, video.videoHeight);
    const x = Math.max(0, Math.round(rect.x + (rect.width - width) / 2));
    const y = Math.max(0, Math.round(rect.y + rect.height * TEXT_AT - height / 2));
    detail.drawImage(video, x, y, width, height, 0, 0, width, height);
    return sharpnessOf(toGray(detail.getImageData(0, 0, width, height).data), width);
  };

  return async () => {
    const scale = ANALYSIS_SIDE / Math.max(video.videoWidth, video.videoHeight);
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (small?.canvas.width !== width || small.canvas.height !== height) small = canvasOf(width, height);
    // Réduite avant d'être relue : recopier une image 4K en mémoire prend des
    // centaines de millisecondes sur un téléphone. En « low », le crénelage passe
    // pour du mouvement et la photo ne part pas.
    const bitmap = await createImageBitmap(video, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: "medium",
    }).catch(() => null);
    small.drawImage(bitmap ?? video, 0, 0, width, height);
    bitmap?.close();
    const gray = toGray(small.getImageData(0, 0, width, height).data);
    return { gray, width, height, sharpness: sharpness() };
  };
}

function drawPhoto(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, PHOTO_SIDE / Math.min(width, height));
  const context = canvasOf(Math.round(width * scale), Math.round(height * scale));
  context.drawImage(source, 0, 0, context.canvas.width, context.canvas.height);
  return new Promise((resolve, reject) => {
    context.canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("La photo n'a pas pu être prise."))),
      "image/jpeg",
      0.9,
    );
  });
}

export const takePhoto = (video: HTMLVideoElement) => drawPhoto(video, video.videoWidth, video.videoHeight);

/** Une image choisie sur l'appareil, réduite et sans ses métadonnées (position comprise). */
export async function importPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    return await drawPhoto(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}
