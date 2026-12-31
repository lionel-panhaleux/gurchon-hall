import {
  cardPrint,
  createBurstMemory,
  createShutterGate,
  guideRect,
  looksLikeCard,
  measure,
  sideCoverages,
} from "gurchon-card-scan";
import type { AimWaiting, CardPrint } from "gurchon-card-scan";

/** Une image de la caméra, réduite en niveaux de gris, et la netteté du texte lue sans réduction. */
export interface AimFrame {
  gray: Uint8Array;
  width: number;
  height: number;
  sharpness: number;
}

/** `next` : la carte devant l'objectif est déjà prise. */
export type AimHint = AimWaiting | "next";

export interface AimVerdict {
  hint: AimHint;
  found: boolean;
  fire: boolean;
}

/**
 * La visée d'une rafale : dit quand une carte pas encore prise tient immobile et
 * nette dans le cadre. `taken` retient la carte photographiée, à la main ou non,
 * pour ne pas la reprendre.
 */
export function createAim() {
  const memory = createBurstMemory();
  let gate = createShutterGate();
  let previous: Uint8Array | null = null;
  let print: CardPrint | null = null;
  return {
    push({ gray, width, height, sharpness }: AimFrame): AimVerdict {
      const rect = guideRect(width, height);
      const found = looksLikeCard(sideCoverages(gray, width, height, rect));
      const before = previous?.length === gray.length ? previous : null;
      const { motion } = measure(gray, before, width, rect);
      previous = gray;
      print = cardPrint(gray, width, rect);
      if (!memory.isNew(found, print)) return { hint: "next", found, fire: false };
      const { fire, waiting } = gate.push({ found, motion, sharpness });
      return { hint: waiting, found, fire };
    },
    taken(): void {
      if (print) memory.taken(print);
      gate = createShutterGate();
    },
  };
}
