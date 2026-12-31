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
version majeure, et un scan n'ouvre plus de formulaire. La lecture reste locale. Les
photos, elles, ne le sont plus toutes depuis D5.

Le jeu d'étude passe dans l'application le même jour :

- **D5.** Une partie des scans sert les bancs : une correction sur deux et une validation
  sur trois, au hasard. Activé d'office, avec un réglage pour refuser.
- **D6.** Aucun compte n'est joint : seulement les marques `user-submitted` et `beta`. Si
  la réponse diffère de la proposition sur les trois points (carte, langue, extension),
  l'application demande, pour cette photo, si le compte peut être joint pour recontacter
  la personne.
- **D7.** Partent aussi le modèle du téléphone et le navigateur, les réglages de prise de
  vue et la durée de lecture.
- **D8.** Ces photos ont leur banc, `users`, et comptent aussi dans les autres, dès
  l'envoi, sans relecture.
- **D9.** `ocr-staging` est repris en entier dans Gurchon Hall : photos, étiquettes,
  bancs. Un rôle `tester` s'ajoute entre `user` et `admin`. Un testeur ne voit que ses
  photos, un administrateur les voit toutes.
- **D10.** Les comptes d'`ocr-staging` se rapprochent de ceux de Gurchon Hall par
  l'adresse e-mail.
- **D11.** Garde : 7 jours sur l'appareil, jusqu'à la fin de l'étude pour les photos
  transférées.
- **D12.** La collecte sort en même temps que la bêta.

## Choix faits en construisant, à relire

- **P1. Rien de neuf dans `/sync`.** Une carte validée devient un `stock.upsert`
  ordinaire. Les scans en attente ne se voient donc que sur l'appareil qui les a pris.
  Le serveur ne change que pour l'étude (P11).
- **P2. Une base IndexedDB à part**, `<base du compte>-scans`. Le miroir garde sa
  version Dexie : revenir à une version sans scan l'ouvre encore. La déconnexion
  supprime les deux.
- **P3. Valider ajoute, sans remplacer.** Un scan compte pour un exemplaire de plus
  sur l'entrée existante, dont les notes restent. Les validations passent l'une
  après l'autre : deux scans de la même carte comptent pour deux.
- **P4. Corriger vaut valider.** Pas de brouillon corrigé en attente, et pas de
  « Tout valider » : chaque carte se vérifie.
- **P5. Après 7 jours**, une carte reconnue reste à valider sans sa photo ; un scan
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
- **P11. Huit routes sous `/etude`, une table, un rôle** (R24, `a7d3f05b9c28`). Les images
  sont des fichiers (`STUDY_PHOTO_DIR`), hors de la base, pour que ses sauvegardes ne les
  recopient pas ; 5 Gio au plus (`STUDY_PHOTO_MAX_BYTES`), 507 au-delà.
- **P12. Le tirage se fait à la prise de vue.** Une photo qui ne partira pas est allégée
  aussitôt, les autres gardent l'image entière, dont l'étude a besoin.
- **P13. L'anonymat ne s'arrête pas à la colonne vide.** La date est ramenée au jour, dans
  la base et sur le fichier, et la ligne du journal des requêtes ne porte pas le compte :
  l'heure exacte aurait suffi à relier la photo à la personne. Le serveur retire les
  métadonnées de l'image, position comprise, sauf l'orientation.
- **P14. L'envoi n'est pas dans la file `/sync`.** Il a sa propre file, part quand
  l'application est ouverte et en ligne, et abandonne après 7 jours. Une étude en panne
  ne bloque jamais la synchronisation.
- **P15. « Trois points » pour une carte non reconnue.** Rien n'était proposé : tout
  diffère, la question se pose. Elle ne se pose que si la photo est tirée.
- **P16. Le poids se met au rapport, pas dans les bancs.** `bench` sépare les taux par
  provenance et par appareil (`bySource`, `byDevice`), et pèse les lectures des téléphones
  par l'inverse du tirage (2 pour une correction, 3 pour une validation).
- **P17. Le partage se règle par appareil et par compte**, et le refus survit à une
  déconnexion. Les photos de l'étude ne figurent pas dans l'export du compte.

## Limites connues

- La lecture n'a été mesurée que sur PC. Sa durée et sa mémoire sur un téléphone, et
  tout le parcours sur Safari et iOS, restent à vérifier.
- Les tests de bout en bout lisent des cartes dessinées : ils prouvent que la chaîne
  fonctionne, pas son taux de réussite. Celui-ci se mesure au banc, sur les photos du jeu
  d'étude.
- **Une photo donnée sans compte ne peut pas être retirée à la demande de la personne** :
  rien ne permet de la retrouver. L'application le dit à côté du réglage.
- **« Sans compte » n'est pas « anonyme » à coup sûr.** Avec peu d'utilisateurs, un modèle
  de téléphone rare peut désigner quelqu'un, et la photo peut montrer plus que la carte.
  Les journaux de nginx gardent l'adresse IP et l'heure des envois : je n'ai pas vérifié
  leur durée de garde sur le VPS.
- **L'activation d'office** relève du RGPD et de la règle sur la lecture d'informations
  dans le terminal (modèle de l'appareil). Aucun juriste n'a relu ce choix.
- Un utilisateur qui a accepté d'être recontacté ne revoit pas ses photos dans
  l'application : l'écran d'étude s'ouvre aux testeurs. Un administrateur les supprime à
  sa demande.
- Les étiquettes `user-submitted` ne sont pas relues : une validation faite trop vite
  devient une étiquette fausse. Un administrateur peut les corriger.
- Les promos de Black Chantry que l'outil de collecte ajoutait n'existent pas dans le
  catalogue de Gurchon Hall. À la reprise, ces photos perdent leur extension, et la note
  en garde le code.
- `#/etude` ne redresse pas les photos, au contraire de l'outil de collecte.
- Le choix de l'objectif, présent dans la page de collecte, n'est pas repris.
- La caméra demande HTTPS et l'accord de l'utilisateur. « Choisir des photos » sert de
  recours.

## Recette, sur `gurchon-staging.spigushe.com` et un téléphone

1. Scanner cinq cartes en rafale, la suivante posée sur la précédente : cinq scans, sans
   doublon.
2. Relever la durée de lecture d'une carte et vérifier que l'appareil ne ferme pas la
   page.
3. Valider une carte, en corriger une autre : la collection reçoit les deux et les
   photos disparaissent.
4. Passer en mode avion après une première lecture, choisir une photo : elle est lue.
5. Refuser l'accès à la caméra : le message renvoie vers les photos.
6. Refaire 1 à 3 sur un iPhone.
7. Se déconnecter puis se reconnecter : « Lectures à valider » est vide.
8. Relire le réglage « Aider à améliorer la lecture », le couper, valider plusieurs
   cartes : aucune requête vers `/etude`.
9. Le remettre, valider ou corriger une dizaine de cartes : quelques photos arrivent dans
   `#/etude`, vues par un administrateur, sans nom de compte.
10. Corriger une carte non reconnue jusqu'à voir la question, accepter : le nom et
    l'adresse apparaissent sur cette photo seulement.
11. Donner le rôle `tester` à un compte : la ligne « Étude du scan » paraît sur son écran
    Compte, et il n'y voit que ses photos.
12. Reprendre une copie des photos d'`ocr-staging` et comparer les effectifs des bancs.
