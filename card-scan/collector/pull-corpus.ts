/** Le jeu d'étude tenu par l'outil de collecte, pour un dernier rapatriement. */
import { readFile } from "node:fs/promises";
import type { CorpusServer } from "../bench/pull-corpus.ts";
import { parseAccounts } from "./accounts.ts";

const PHOTO_FILE = /^\.\.\/photos\/([^/]+)\.jpg$/;

/** Le fichier des comptes sur le poste, depuis `card-scan/` (ignoré par git). */
export const ACCOUNTS_FILE = "../ops/secrets/card_scan/accounts.txt";

export interface Credentials {
  name: string;
  password: string;
}

/** Le premier administrateur du fichier des comptes : lui seul peut tout rapatrier. */
export async function adminFrom(path: string): Promise<Credentials> {
  const accounts = parseAccounts(await readFile(path, "utf8"));
  return accounts.find((account) => account.role === "admin")!;
}

export function collectorServer({ name, password }: Credentials): CorpusServer {
  return {
    session: { path: "/api/session", body: { name, password } },
    benches: "/api/benches",
    labels: (bench) => `/api/benches/${bench}/labels`,
    image: (id) => `/api/photos/${id}/image`,
    read: ({ file, ...label }) => ({ id: typeof file === "string" ? PHOTO_FILE.exec(file)?.[1] : undefined, label }),
  };
}
