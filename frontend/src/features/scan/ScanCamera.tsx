import { useEffect, useId, useRef, useState } from "react";
import { guideRect } from "gurchon-card-scan";
import { Sheet, SheetHeader } from "../../components/Sheet";
import { plural } from "../../labels";
import { createAim, type AimHint } from "./aim";
import type { ScanShot } from "../../offline/vtes";
import {
  closeCamera,
  createFrameGrabber,
  openCamera,
  setZoom,
  takePhoto,
  tuneCamera,
  type ZoomRange,
} from "./camera";

/** D'une analyse à la suivante, calcul compris ; jamais moins de 30 ms de répit. */
const INTERVAL_MS = 90;

const HINTS: Record<AimHint, string> = {
  frame: "Placez la carte dans le cadre.",
  motion: "Trop de mouvement…",
  focus: "Mise au point…",
  hold: "Ne bougez plus…",
  next: "Prise. Posez la carte suivante par-dessus, ou retirez celle-ci.",
};

interface Aiming {
  hint: AimHint;
  found: boolean;
  /** Dimensions de l'image analysée, qui sont celles du cadre dessiné. */
  width: number;
  height: number;
}

const START: Aiming = { hint: "frame", found: false, width: 0, height: 0 };

const same = (a: Aiming, b: Aiming) =>
  a.hint === b.hint && a.found === b.found && a.width === b.width && a.height === b.height;

/**
 * La prise de vue en rafale : la caméra reste ouverte, chaque carte immobile
 * dans le cadre se photographie toute seule. La lecture se fait pendant ce temps
 * et ne retient jamais la carte suivante.
 */
export function ScanCamera({
  onPhoto,
  onClose,
}: {
  onPhoto: (photo: Blob, shot: ScanShot) => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const zoomId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const shootRef = useRef<(capture: "auto" | "shutter") => Promise<void>>(async () => {});
  const onPhotoRef = useRef(onPhoto);
  const zoomRef = useRef<number | undefined>(undefined);
  const [aiming, setAiming] = useState(START);
  const [shots, setShots] = useState(0);
  const [zoom, setZoomRange] = useState<ZoomRange | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onPhotoRef.current = onPhoto;
  }, [onPhoto]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let active = true;
    let timer = 0;
    const aim = createAim();

    const shoot = async (capture: "auto" | "shutter") => {
      if (!video.videoWidth) return;
      aim.taken();
      try {
        const photo = await takePhoto(video);
        await onPhotoRef.current(photo, { capture, zoom: zoomRef.current });
        navigator.vibrate?.(60);
        if (active) setShots((count) => count + 1);
      } catch {
        if (active) setError("La photo n'a pas pu être gardée. L'espace libre de l'appareil est peut-être insuffisant.");
      }
    };
    shootRef.current = shoot;

    const grab = createFrameGrabber(video);
    const analyse = async () => {
      const started = performance.now();
      if (video.videoWidth) {
        const frame = await grab();
        if (!active) return;
        const { fire, hint, found } = aim.push(frame);
        const next = { hint, found, width: frame.width, height: frame.height };
        setAiming((current) => (same(current, next) ? current : next));
        if (fire) await shoot("auto");
      }
      if (active) timer = window.setTimeout(() => void analyse(), Math.max(30, INTERVAL_MS - (performance.now() - started)));
    };

    const start = async () => {
      const stream = await openCamera();
      // Fermé pendant la demande d'autorisation.
      if (!active) return closeCamera(stream);
      streamRef.current = stream;
      video.srcObject = stream;
      await video.play().catch(() => {});
      const range = await tuneCamera(stream);
      if (!active) return;
      zoomRef.current = range?.value;
      setZoomRange(range);
      await analyse();
    };
    start().catch(() => {
      if (active) setError("La caméra ne s'ouvre pas. Vérifiez son autorisation, ou choisissez des photos.");
    });

    return () => {
      active = false;
      window.clearTimeout(timer);
      if (streamRef.current) closeCamera(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  // La caméra ne reste pas allumée quand l'application passe à l'arrière-plan.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) onClose();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [onClose]);

  const changeZoom = (value: number) => {
    zoomRef.current = value;
    setZoomRange((range) => range && { ...range, value });
    if (streamRef.current) void setZoom(streamRef.current, value);
  };

  return (
    <Sheet titleId={titleId} titleRef={titleRef} onClose={onClose} className="scan-camera" data-testid="scan-camera">
      <SheetHeader title="Scanner en rafale" titleId={titleId} titleRef={titleRef} onClose={onClose} />
      {error && (
        <p className="error-text" role="alert" data-testid="scan-camera-error">
          {error}
        </p>
      )}
      <p className="scan-camera__hint" role="status" data-testid="scan-camera-hint">
        {HINTS[aiming.hint]}
      </p>
      <div className="scan-camera__view">
        <video ref={videoRef} className="scan-camera__video" autoPlay muted playsInline />
        {aiming.width > 0 && (
          <svg className="scan-camera__guide" viewBox={`0 0 ${aiming.width} ${aiming.height}`} aria-hidden="true">
            <rect {...guideRect(aiming.width, aiming.height)} rx="8" data-found={aiming.found || undefined} />
          </svg>
        )}
        {/* Une nouvelle clé rejoue l'éclair à chaque prise. */}
        {shots > 0 && <span key={shots} className="scan-camera__flash" aria-hidden="true" />}
      </div>
      {zoom && (
        <div className="field">
          <label htmlFor={zoomId}>Zoom {zoom.value.toFixed(1)}×</label>
          <input
            id={zoomId}
            type="range"
            min={zoom.min}
            max={zoom.max}
            step={zoom.step}
            value={zoom.value}
            onChange={(event) => changeZoom(Number(event.target.value))}
          />
        </div>
      )}
      <div className="scan-camera__actions">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => void shootRef.current("shutter")}
          data-testid="scan-camera-shoot"
        >
          Photographier
        </button>
        <button type="button" className="btn btn-primary" onClick={onClose} data-testid="scan-camera-done">
          {shots === 0 ? "Terminer" : `Terminer (${plural(shots, "carte")})`}
        </button>
      </div>
    </Sheet>
  );
}
