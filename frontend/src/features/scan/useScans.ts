import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useLiveQuery } from "../../offline/react";
import {
  deleteExpiredPhotos,
  listScans,
  scansDbOf,
  useVtesOffline,
  type ScanRow,
  type ScansDb,
} from "../../offline/vtes";
import { scanCardsFrom } from "./scanCatalog";
import { openCardReader } from "./scanClient";
import { ScanQueue, type QueueState } from "./scanQueue";

const HOUR_MS = 60 * 60 * 1000;

export function useScansDb(): ScansDb {
  const { db } = useVtesOffline();
  return useMemo(() => scansDbOf(db.name), [db]);
}

/** Les scans à valider, le plus ancien d'abord ; `undefined` avant la première lecture. */
export function useScans(): ScanRow[] | undefined {
  const db = useScansDb();
  return useLiveQuery(useCallback(() => listScans(db), [db]));
}

/** Supprime les photos arrivées en fin de garde, à l'ouverture de l'application puis chaque heure. */
export function useExpiredPhotosCleanup(): void {
  const db = useScansDb();
  useEffect(() => {
    // Base fermée ou refusée par le navigateur : la prochaine ouverture réessaiera.
    const clean = () => void deleteExpiredPhotos(db).catch(() => {});
    clean();
    const timer = window.setInterval(clean, HOUR_MS);
    return () => window.clearInterval(timer);
  }, [db]);
}

/** Lit les photos en attente tant que l'écran est ouvert. */
export function useScanQueue(queuedCount: number): { state: QueueState; retry: () => void } {
  const runtime = useVtesOffline();
  const db = useScansDb();
  const queue = useMemo(
    () =>
      new ScanQueue(db, async () => {
        const [catalog, sets] = await Promise.all([runtime.catalog.load(), runtime.db.cardSets.toArray()]);
        return openCardReader(scanCardsFrom(catalog, new Map(sets.map((set) => [set.id, set]))));
      }),
    [db, runtime],
  );

  useEffect(() => {
    queue.start();
    return () => queue.close();
  }, [queue]);

  useEffect(() => {
    if (queuedCount > 0) void queue.wake();
  }, [queue, queuedCount]);

  const state = useSyncExternalStore(queue.subscribe, queue.snapshot);
  const retry = useCallback(() => void queue.wake(), [queue]);

  // Moteur absent hors ligne : on réessaie dès que le réseau revient.
  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);

  return { state, retry };
}
