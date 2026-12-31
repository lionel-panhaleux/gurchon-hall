import { useCallback, useEffect, useRef, useState } from "react";
import { useApiClient } from "../../app/apiClientContext";
import { listBenches, listPhotos, valueOf, type PhotoPage } from "./studyApi";
import type { StudyBench, StudySource } from "./studyModel";

interface StudyData extends PhotoPage {
  benches: StudyBench[];
}

/** Les photos envoyées et les bancs, lus au serveur ; `reload` après chaque changement. */
export function useStudyPhotos(source: StudySource | null) {
  const client = useApiClient();
  const [data, setData] = useState<StudyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  /** Seule la dernière demande compte : un filtre changé en route écarte la précédente. */
  const load = useCallback(
    async (offset: number) => {
      const request = ++latest.current;
      try {
        const [page, benches] = await Promise.all([listPhotos(client, source, offset), listBenches(client)]);
        const next = { ...valueOf(page), benches: valueOf(benches) };
        if (request !== latest.current) return;
        setError(null);
        setData((current) =>
          offset === 0 || !current ? next : { ...next, items: [...current.items, ...next.items] },
        );
      } catch (failure) {
        if (request === latest.current) setError((failure as Error).message);
      }
    },
    [client, source],
  );

  useEffect(() => {
    // Hors du rendu de l'effet : la réponse arrive plus tard.
    void Promise.resolve().then(() => load(0));
    return () => {
      latest.current += 1;
    };
  }, [load]);

  return {
    data,
    error,
    reload: useCallback(() => load(0), [load]),
    more: useCallback(() => load(data?.items.length ?? 0), [load, data]),
  };
}
