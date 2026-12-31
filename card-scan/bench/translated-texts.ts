// Écrit `data/translated-texts.json` depuis `scan-catalog.json` : les textes de
// carte traduits (français, espagnol), par identifiant VEKN.
//
//   npm run catalog && npm run texts
//
// L'application ne garde que le texte anglais de chaque carte. Sans les
// traductions, une carte française ne se reconnaît plus qu'à son titre : 62 % de
// cartes en tête au lieu de 90 % sur les 78 photos du 2026-12-30.
import { readFile, writeFile } from "node:fs/promises";
import type { ScanCard } from "../src/types.ts";

const cards = JSON.parse(await readFile("scan-catalog.json", "utf8")) as ScanCard[];
const texts: Record<string, Record<string, string>> = {};
for (const card of [...cards].sort((a, b) => a.id - b.id)) {
  const translated = Object.entries(card.texts ?? {}).filter(([language]) => language !== "en");
  if (translated.length > 0) texts[card.id] = Object.fromEntries(translated);
}
const lines = Object.entries(texts).map(([id, text]) => `${JSON.stringify(id)}:${JSON.stringify(text)}`);
await writeFile(new URL("../data/translated-texts.json", import.meta.url), `{\n${lines.join(",\n")}\n}\n`);
console.log(`${lines.length} cartes traduites écrites`);
