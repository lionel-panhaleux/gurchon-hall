# Décisions : Lot 22, scan des cartes en bêta

> Statut : en cours, ouvert le 2026-12-31 ; version attribuée à la mise en service
> Lot : 22
> Voir aussi : [étude de la reconnaissance](../a-venir/card-scan-etude.md), [card-scan/README.md](../../../card-scan/README.md), [couche offline](../../../frontend/src/offline/README.md)

La reconnaissance d'une carte par photo, étudiée depuis le 2026-12-12 dans
`card-scan/`, entre dans l'application sous l'étiquette « Bêta ». On scanne les
cartes à la suite, puis on valide ou on corrige chaque lecture dans un espace de la
Collection.

## Demandes de l'utilisateur, 2026-12-31

- **D1.** Le scan sort en bêta sur le site, avec ce que l'étude sait déjà faire.
- **D2.** Les cartes se scannent en rafale.
- **D3.** Un espace réservé de la Collection, « Lectures à valider », garde les lectures.
  Chacune se valide à la main et se corrige, avec la photo sous les yeux.
  Nom choisi le même jour, à la place de « À confirmer » ; le bouton devient « Valider ».
- **D4.** Une photo est supprimée après 7 jours, ou dès que la lecture est
  confirmée ou corrigée.

D1 à D3 remplacent deux décisions de cadrage du 2026-12-12 : le scan n'attend plus une
version majeure, et un scan n'ouvre plus de formulaire. La règle « tout en local »
reste : aucune photo n'est envoyée.

## Choix faits en construisant, à relire

- **P1. Aucun changement côté serveur.** Ni route, ni migration, ni type `/sync`. Une
  carte confirmée devient un `stock.upsert` ordinaire. Les scans en attente ne se
  voient donc que sur l'appareil qui les a pris.
- **P2. Une base IndexedDB à part**, `<base du compte>-scans`. Le miroir garde sa
  version Dexie : revenir à une version sans scan l'ouvre encore. La déconnexion
  supprime les deux.
- **P3. Confirmer ajoute, sans remplacer.** Un scan compte pour un exemplaire de plus
  sur l'entrée existante, dont les notes restent. Les confirmations passent l'une
  après l'autre : deux scans de la même carte comptent pour deux.
- **P4. Corriger vaut confirmer.** Pas de brouillon corrigé en attente, et pas de
  « Tout confirmer » : chaque carte se vérifie.
- **P5. Après 7 jours**, une carte reconnue reste à confirmer sans sa photo ; un scan
  non reconnu, ou jamais lu, est supprimé. Le nettoyage se fait à l'ouverture de
  l'application puis toutes les heures : tant qu'elle reste fermée, les photos restent
  sur l'appareil.
- **P6. La lecture demande la page ouverte.** Les photos attendent sinon, et la
  lecture reprend au retour sur « Lectures à valider ».
- **P7. Les fichiers de lecture ne sont pas dans le precache.** Tesseract.js, ses
  modèles anglais et français et les textes traduits des cartes, environ 8 Mo, se
  téléchargent au premier scan et restent en cache pour servir hors ligne. L'application
  les sert elle-même (`assets/ocr/<empreinte>/`), sans appel à un CDN.
- **P8. Les textes français et espagnols** des cartes accompagnent ces fichiers
  (`card-scan/data/translated-texts.json`, régénéré par `npm run texts`) : le miroir
  local n'a que le texte anglais, qui ne suffit pas à reconnaître une carte traduite.
- **P9. Sans les modèles de symboles d'extension.** Ils pèsent 6,5 Mo et les droits sur
  ces découpes ne sont pas vérifiés. L'extension vient de l'année de la ligne de
  droits, ou à défaut de la dernière impression ; « À vérifier » signale ce second cas.
- **P10. La visée passe dans la librairie** (`card-scan/src/aim/detect.ts`). La page de
  collecte et l'application partagent le même déclenchement.

## Limites connues

- La lecture n'a été mesurée que sur PC. Sa durée et sa mémoire sur un téléphone, et
  tout le parcours sur Safari et iOS, restent à vérifier.
- Les tests de bout en bout lisent des cartes dessinées : ils prouvent que la chaîne
  fonctionne, pas son taux de réussite. Celui-ci se mesure au banc, sur les photos du jeu
  d'étude.
- Le choix de l'objectif, présent dans la page de collecte, n'est pas repris.
- La caméra demande HTTPS et l'accord de l'utilisateur. « Choisir des photos » sert de
  recours.

## Recette, sur `gurchon-staging.spigushe.com` et un téléphone

1. Scanner cinq cartes en rafale, la suivante posée sur la précédente : cinq scans, sans
   doublon.
2. Relever la durée de lecture d'une carte et vérifier que l'appareil ne ferme pas la
   page.
3. Confirmer une carte, en corriger une autre : la collection reçoit les deux et les
   photos disparaissent.
4. Passer en mode avion après une première lecture, choisir une photo : elle est lue.
5. Refuser l'accès à la caméra : le message renvoie vers les photos.
6. Refaire 1 à 3 sur un iPhone.
7. Se déconnecter puis se reconnecter : « Lectures à valider » est vide.
