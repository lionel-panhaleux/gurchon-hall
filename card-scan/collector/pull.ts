// Rapatrie le jeu d'étude depuis le service de collecte, avant son retrait.
//
//   node collector/pull.ts [--url https://ocr-staging.spigushe.com] [--out corpus]
//                          [--accounts <accounts.txt>]
//
// Se connecte avec le premier compte admin du fichier des comptes, jamais avec
// un mot de passe en argument.
import { parseArgs } from "node:util";
import { printReport, pullCorpus } from "../bench/pull-corpus.ts";
import { ACCOUNTS_FILE, adminFrom, collectorServer } from "./pull-corpus.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "https://ocr-staging.spigushe.com" },
    out: { type: "string", default: "corpus" },
    accounts: { type: "string", default: ACCOUNTS_FILE },
  },
});

try {
  const server = collectorServer(await adminFrom(values.accounts));
  printReport(values.out, await pullCorpus({ url: values.url, out: values.out, server }));
} catch (error) {
  console.error(`Rapatriement interrompu : ${(error as Error).message}`);
  process.exit(1);
}
