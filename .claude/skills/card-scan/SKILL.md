---
name: card-scan
description: Développer la librairie gurchon-card-scan (`card-scan/`), qui reconnaît une carte VtES sur une photo, entièrement sur l'appareil : structure, contrat des moteurs d'OCR, format du catalogue, conventions, pièges, puis intégration dans la PWA. À utiliser pour toute modification de `card-scan/` et pour préparer le lot qui branchera le scan.
---

# Librairie gurchon-card-scan

Développée à côté de l'application, et compilée par le front depuis le Lot 22 (scan en
bêta, `docs/lots/22-scan-beta/decisions.md`). `run.ps1` ne la connaît pas : on lance ses
commandes depuis `card-scan/`. Sa CI est un job de `ci.yml`, doublé par
`.github/workflows/card-scan.yml` pour la branche `feat/card-scan`.

## Structure

- `src/` : le code qui ira dans la PWA. Cœur pur (`text/`, `match/`,
  `printing/`, `language/`, `scan.ts`), sans réseau, sans Dexie, sans fichier.
- `src/engines/` : un adaptateur par moteur d'OCR, derrière `OcrEngine`
  (`recognize`, `terminate`). Tesseract.js aujourd'hui ; un autre moteur ou un
  modèle entraîné s'ajoute ici sans toucher au cœur.
- `src/locate/` : place de la carte dans la photo, remise à plat, image à lire.
  La page de collecte s'en sert aussi, servie sans ses types.
- `src/aim/` : la visée (carte immobile, nette, pas encore prise), commune à
  l'application et à la page de collecte.
- `src/symbols/` : reconnaissance du symbole d'extension sur la carte à plat, par
  corrélation des contours avec des modèles tirés des scans de krcg
  (`symbols.json`, hors du dépôt). `printing/preferSymbol.ts` en tire l'ordre des
  impressions.
- `bench/` : ce qui ne sert qu'à l'étude (conversion du catalogue krcg, banc,
  métriques). N'ira pas dans la PWA.
- `collector/` : outil web temporaire qui collecte les photos du jeu d'étude
  (serveur Node sans dépendance, page dans `public/`, rapatriement). Rien dans
  `src/` ni `bench/` n'en dépend ; ses tests sont les `tests/collector-*`. Il sera
  retiré une fois l'OCR publié (liste dans le journal).
- `tests/` : vitest, sur un échantillon réel de krcg
  (`tests/fixtures/krcg-sample.json`) et des lectures réelles de Tesseract.

## Commandes (depuis `card-scan/`)

- `npm test`, `npm run typecheck` : à garder verts à chaque changement.
- `npm run catalog` (ou `-- --from-dir <dossier>`) : écrit `scan-catalog.json`
  depuis krcg.
- `npm run texts` : écrit `data/translated-texts.json` (textes français et espagnols,
  versionné, servi par l'application) depuis `scan-catalog.json`.
- `npm run symbols -- --exclude corpus/all/labels.json` : écrit `symbols.json`,
  sans les cartes du jeu d'étude.
- `npm run bench -- --corpus <dossier> [--symbols symbols.json] [--baseline <rapport>]` :
  skill `etude-ocr`.
- `npm run collector` : lance la collecte en local (variables dans le README).
- `npm run corpus:pull` : rapatrie le jeu d'étude depuis Gurchon Hall (skill
  `etude-ocr`) ; `npm run collector:pull`, depuis l'ancien outil.

## Itérer

Méthode à privilégier (décision de l'utilisateur du 2026-12-12) : une itération,
une PR vers la branche du projet.

1. Partir de `feat/card-scan` à jour : `git switch -c card-scan/<sujet>`
   (par exemple `card-scan/prefiltre`).
2. Faire le changement, garder `npm run typecheck` et `npm test` verts, relancer
   le banc si la lecture ou le rapprochement change (skill `etude-ocr`), et
   noter la mesure dans le journal dans la même branche.
3. Proposer à l'utilisateur un découpage en commits, chacun avec sa commande
   `git add` et son message (style de l'historique : une ligne en français,
   `feat(card-scan): …`, `docs(card-scan): …`). L'utilisateur commite, pousse
   et ouvre la PR vers `feat/card-scan` ; l'agent ne commite pas, ne pousse
   pas et n'ouvre pas de PR.
4. La CI temporaire (`.github/workflows/card-scan.yml`) tourne sur la PR : liens
   de la documentation, types et tests. La description de la PR reprend les
   taux du banc avant et après.

## Conventions

- Le scan **propose**, il ne décide pas : cartes classées, impressions classées
  avec leur raison (`set-symbol`, `only-printing`, `copyright-year`,
  `copyright-holder`, `fallback`), langue devinée ou nulle. Toutes les impressions restent dans la
  liste.
- Une lecture douteuse rend nul plutôt qu'une valeur fausse (année hors bornes,
  langue sur une égalité).
- Toute règle nouvelle a un test, sur une lecture réelle quand c'est possible :
  ajouter la lecture brute du moteur aux fixtures plutôt qu'un texte inventé.
- Impressions, dates et titulaires viennent de krcg : `prints[].set.code`,
  `expansions.json` (`company`, `release_date`) et les dates d'occurrence
  (promos, POD). Vérifier dans les données ou par Primogen, jamais de mémoire.
- Code et identifiants en anglais, commentaires et docs en français.

## Pièges

- Node ≥ 24 exécute le TypeScript directement : syntaxe effaçable seulement
  (`erasableSyntaxOnly` : ni `enum`, ni `namespace`, ni propriétés de paramètre),
  imports avec l'extension `.ts`, `import type` pour les types.
- Lancer vitest depuis PowerShell en `C:\…`, comme pour le front.
- En Node, Tesseract.js télécharge `eng.traineddata` et `fra.traineddata` au
  premier lancement et les garde dans le dossier courant (ignorés par git) : le
  premier banc demande du réseau.
- Les avertissements « Image too small to scale » de Tesseract viennent de zones
  minuscules de l'image et sont sans effet sur le résultat.
- Le rapprochement compare chaque ligne lue aux 5 955 noms de l'index (noms
  anglais et traductions distinctes). Depuis le 2026-12-18, il passe par un
  préfiltre sans perte (`similarityAtLeast` : écart de longueur, puis distance
  bornée au seuil), qui rend exactement les mêmes cartes que le calcul complet ;
  `tests/prefilter.test.ts` le vérifie contre une copie du calcul d'avant. Tout
  changement du score (`lineScore`) doit garder les deux chemins d'accord.
- Le banc rend `matchMsMean` et `matchMsMax` à côté des temps de lecture : le
  temps du rapprochement se suit à part de celui de l'OCR.

## Dans l'application (Lot 22)

- Le front prend `src/index.ts` par un alias (`gurchon-card-scan`, `vite.config.ts`,
  `vitest.config.ts`, `tsconfig.app.json`), sans dépendance npm. Un changement ici
  change donc l'application : relancer aussi le build et les tests de `frontend/`.
- `frontend/src/features/scan/` : `scanCatalog.ts` construit les `ScanCard` depuis le
  miroir Dexie, `scan.worker.ts` lit hors du fil principal, `scanQueue.ts` lit une photo
  à la fois, `aim.ts` et `camera.ts` tiennent la rafale.
- `frontend/src/offline/vtes/scans.ts` : la base des scans en attente, la durée de
  garde des photos et la confirmation, qui passe par `stock.upsert`.
- `frontend/ocrAssets.ts` sert le moteur, ses modèles et les textes traduits, **hors du
  precache**. Un nouveau fichier de lecture s'ajoute là, et le nombre d'entrées du
  cache `ocr` (`vite.config.ts`) se revoit.
- `engines/tesseract.ts` sert au banc ; l'application a son adaptateur
  (`ocrEngine.ts`), qui charge les fichiers servis par elle.
- Reste à faire quand l'étude s'arrête : supprimer `card-scan.yml` et l'exclusion
  `branches-ignore: [feat/card-scan]` de `ci.yml`.
