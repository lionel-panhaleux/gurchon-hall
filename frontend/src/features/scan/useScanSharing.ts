import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useApiClient } from "../../app/apiClientContext";
import { useLiveQuery, useSyncStatus } from "../../offline/react";
import { isScanSharingOn, sendContributions, setScanSharing, subscribeScanSharing } from "../../offline/vtes";
import { deviceInfo } from "./deviceInfo";
import { useScansDb } from "./useScans";

const RETRY_MS = 15 * 60 * 1000;

/** « Aider à améliorer la lecture » : activé par défaut, réglé par appareil et par compte. */
export function useScanSharing(): [boolean, (on: boolean) => void] {
  const db = useScansDb();
  const on = useSyncExternalStore(
    subscribeScanSharing,
    useCallback(() => isScanSharingOn(db.name), [db]),
  );
  return [on, useCallback((next: boolean) => void setScanSharing(db, next).catch(() => {}), [db])];
}

/**
 * Envoie les photos données à l'étude, où que l'on soit dans l'application : dès
 * qu'il y en a une et du réseau, puis tous les quarts d'heure s'il en reste.
 */
export function useContributionSender(): void {
  const db = useScansDb();
  const client = useApiClient();
  const { online } = useSyncStatus();
  const count = useCallback(() => db.contributions.count(), [db]);
  const waiting = useLiveQuery(count) ?? 0;
  const sending = useRef(false);
  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      await sendContributions(client, db, await deviceInfo());
    } catch {
      // Réseau perdu en route : la photo reste en attente.
    } finally {
      sending.current = false;
    }
  }, [client, db]);

  useEffect(() => {
    if (online && waiting > 0) void send();
  }, [online, waiting, send]);

  useEffect(() => {
    if (!online || waiting === 0) return;
    const timer = window.setInterval(() => void send(), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [online, waiting, send]);
}
