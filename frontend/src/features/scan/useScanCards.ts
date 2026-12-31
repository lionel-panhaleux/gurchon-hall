import { useCallback } from "react";
import { useLiveQuery } from "../../offline/react";
import { useVtesOffline, type CardRow, type ScanRow } from "../../offline/vtes";

/** Les cartes proposées par la lecture, dans son ordre, lues au miroir du catalogue. */
export function useScanCards(scan: ScanRow): CardRow[] | undefined {
  const { db } = useVtesOffline();
  const key = scan.reading?.cardIds.join(",") ?? "";
  const query = useCallback(async () => {
    const rows = await db.cards.bulkGet(key === "" ? [] : key.split(",").map(Number));
    return rows.filter((row) => row !== undefined);
  }, [db, key]);
  return useLiveQuery(query);
}
