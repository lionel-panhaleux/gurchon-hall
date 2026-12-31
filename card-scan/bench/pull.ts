// Rapatrie le jeu d'étude depuis Gurchon Hall.
//
//   node bench/pull.ts [--url https://api-gurchon.spigushe.com] [--out corpus]
//                      [--account <adresse ou nom d'utilisateur>]
//
// Demande un compte administrateur. Le mot de passe se saisit au clavier, sans
// s'afficher, et ne passe jamais en argument.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { gurchonHall } from "./gurchon-hall.ts";
import { printReport, pullCorpus } from "./pull-corpus.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "https://api-gurchon.spigushe.com" },
    out: { type: "string", default: "corpus" },
    account: { type: "string" },
  },
});

let hidden = false;
const output = new Writable({
  write(chunk, encoding, done) {
    if (!hidden) process.stdout.write(chunk, encoding as BufferEncoding);
    done();
  },
});
const terminal = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
const lines = terminal[Symbol.asyncIterator]();

async function ask(question: string): Promise<string> {
  process.stdout.write(question);
  const { value, done } = await lines.next();
  if (done) throw new Error("saisie interrompue");
  return value;
}

try {
  const account = values.account ?? (await ask("Compte administrateur : "));
  const typed = ask("Mot de passe : ");
  hidden = true;
  const password = await typed;
  hidden = false;
  process.stdout.write("\n");
  printReport(values.out, await pullCorpus({ url: values.url, out: values.out, server: gurchonHall(account, password) }));
} catch (error) {
  console.error(`Rapatriement interrompu : ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  terminal.close();
}
