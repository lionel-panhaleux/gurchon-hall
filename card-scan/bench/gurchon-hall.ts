import type { CorpusServer } from "./pull-corpus.ts";

interface BenchReading {
  vekn_id: number | null;
  set_code: string | null;
  language: string | null;
}

/** Le jeu d'étude tenu par Gurchon Hall (`/etude`), pour un compte administrateur. */
export function gurchonHall(identifier: string, password: string): CorpusServer {
  return {
    session: { path: "/connexion", body: { identifier, password } },
    benches: "/etude/bancs",
    labels: (bench) => `/etude/bancs/${bench}/etiquettes`,
    image: (id) => `/etude/photos/${id}/image`,
    read: (raw) => {
      const reading = raw.reading as BenchReading | null | undefined;
      return {
        id: raw.photo_id,
        label: {
          cardId: raw.vekn_id,
          setCode: raw.set_code,
          language: raw.language,
          note: raw.note || null,
          capture: raw.capture,
          zoom: raw.zoom,
          straightened: raw.straightened,
          source: raw.source,
          device: raw.device,
          browser: raw.browser,
          verdict: raw.outcome,
          readMs: raw.read_ms,
          reading: reading && { cardId: reading.vekn_id, setCode: reading.set_code, language: reading.language },
        },
      };
    },
  };
}
