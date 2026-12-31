import { useEffect } from "react";
import { useApiClient } from "../../app/apiClientContext";
import { useSyncStatus } from "../../offline/react";
import { readLocalAccount, saveLocalAccount, useVtesOffline } from "../../offline/vtes";
import { readAccount } from "./accountApi";

/**
 * Relit le rôle au serveur : la copie locale date de la connexion, et un rôle donné
 * depuis (`tester`, Lot 22) ne se verrait qu'à la reconnexion suivante. Hors ligne ou en
 * cas d'échec, la copie reste. Seul le rôle est repris, pour ne pas défaire un nom à
 * afficher changé pendant la lecture.
 */
export function useRoleRefresh(): void {
  const client = useApiClient();
  const { db } = useVtesOffline();
  const { online } = useSyncStatus();
  useEffect(() => {
    if (!online) return;
    let left = false;
    void (async () => {
      const outcome = await readAccount(client);
      if (left || outcome.kind !== "ok") return;
      const local = await readLocalAccount(db);
      if (!local || local.id !== outcome.value.id || local.role === outcome.value.role) return;
      await saveLocalAccount(db, { ...local, role: outcome.value.role });
    })().catch(() => undefined);
    return () => {
      left = true;
    };
  }, [client, db, online]);
}
