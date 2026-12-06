---
doc_version: 1
last_reviewed: 2026-11-21
---
# Passation de la refonte : état, méthode, décisions

> À lire au début de chaque session (renvoi depuis `.claude/CLAUDE.md`). Mettre à jour la section « État » à chaque ticket
> fusionné, et ajouter ici toute nouvelle décision de méthode de l'utilisateur. Les décisions produit restent dans
> `docs/refonte/questions.md` (une ligne B-nnn chacune) ; rien ne se décide « dans la conversation » sans être écrit.

## État au 2026-11-21

| Sprint | Ticket | État |
| --- | --- | --- |
| 018 | TK-87, TK-88, TK-94, TK-95, TK-96 | ✅ fusionnés |
| 019 | TK-97, TK-138 à TK-142 | ✅ fusionnés (bibliothèque fidèle aux maquettes, reprise des écrans, axe en CI) |
| 019 | TK-98 (fournisseurs d'IA) | ✅ critère 1 complété par TK-93 (moteur `euOnly` + case à la création ; réglage après création au lot 13c, B304) |
| 020 | TK-89 (espace Idée : pages, éditeur, publication, droits) | ✅ fusionné (PR #150, `e8c2247`) |
| 020 | TK-90 (panneau de l'agent, propositions) | ✅ fusionné (PR #154) |
| 020 | TK-91 (maturité, Synthèse, `idea-vN`, « Passer au cadrage ») | ✅ fusionné (PR #158, `da47953`) |
| 021 | TK-92 (vue d'ensemble : `project.overview`, S-overview) | ✅ fusionné (PR #160, `0b4ea76`) |
| 021 | TK-93 (projets en cartes, création en une étape, données en UE) | ✅ fusionné (PR #164, `4d8429a`) ; décisions B297 à B311 ; complète le critère 1 de TK-98 |
| 022 | TK-99a (serveur des propositions : tables, verrou en base, tâche `agent-propose`, `ai.*` / `proposal.*`, contrat 2.9.0) | ✅ fusionné (PR #169, `5fe5f56`) ; décisions B313 à B317 ; ADR 0021 |
| 022 | TK-99b (interface des propositions : `AgentProposeButton`, modale, relecture à plat et en volume, enregistrement par lots) | ✅ fusionné (PR #179, `a09ce95`, remplace la #173) ; décisions B319 à B324 ; suivi serveur : libération d'une proposition verrouillée par un lot échoué (B320) |
| 022 | TK-100 (`spec.deliverables`, forçage, index d'entités, validation par élément et D1, impact amont, contrat 2.10.0) | ✅ fusionné (PR #181, `83439ac`) ; décisions B1, B11, B325 à B328 ; Baseline 0 sans client (D1) renvoyée à TK-104 |
| 022 | TK-101 (`SpecItemSheet`, `ai.prefillItem`, `spec.item.get`, `spec.refs.search`, contrat 2.11.0) | ✅ fusionné (PR #184, `7ffe7c1`) ; décisions B329 à B332 |
| 022 | TK-102 (cahier fonctionnel par état, onglet Fonctionnalités, retrait de l'Assistant et d'`ai.draftBrief`, contrat 3.0.0) | ✅ fusionné (PR #186, `6094e5d`) ; décisions B333 à B337 ; « Relancer » renvoyé à TK-104 |
| 023 | TK-103 (Règles métier, Rôles et permissions, Parcours, contrat 3.1.0, `seed:large` à 300 règles) | ✅ fusionné (PR #187, `e02a57e`) ; décisions B338 à B346 |
| 023 | TK-104 (vue client des 4 onglets, « Valider le cahier », annulation `withdrawn`, `review.remind`, contrat 3.2.0) | ✅ fusionné (PR #193, `67b2556`, remplace la #192) ; décisions B347 à B362 ; critères 9 et 13 prouvés par l'e2e racine de TK-105 en CI, case cochée |
| 023 | TK-105 (volume réel : recherche serveur de la vue client, contrat 3.3.0, `seed:planche` à 355 propositions, champ Zone) | ✅ fusionné (PR #197, `a285bcc0`, remplace la #196) ; décisions B363 à B371 ; e2e racine `e2e/tests/volume-reel.spec.ts` vert en CI |
| 024 | TK-106 (format de spec v2 : `data/tables/<slug>.yaml`, alias `domaine:`, endpoints `zone.verbe` ; migration v1 → v2 en un lot du bot, retour arrière, owner seul ; contrat 3.4.0) | ✅ fusionné (PR #199, `e20aaef9`) ; décisions B372 à B382 (B8, B9, C4 tranchées en autonomie) ; point d'API seul, sans écran |
| 024 | TK-107 (Données : onglets Tables et Jeux d'exemple, feuille Table, `ErTableCard`, contrat 3.5.0) | ✅ fusionné (PR #200, `f8dc74b2`) ; décisions B383 à B416 ; CI : gardes de typographie (h3 sur `text-subsection-title`, jeton `--status-pending-icon`) |
| 024 | TK-108 (Données : lecteur `DiagramViewer` SVG + dagre 3.1.3, ADR 0022, `spec.data.layout.save`, fiche Fiche/YAML/Mermaid ; contrat 3.6.0) | ✅ fusionné (PR #202, `d516799b`) ; décisions B417 à B443 ; CI : titre de PR en minuscule, garde `no-hardcoded-colors` (tracés SVG du diagramme admis) |
| 024 | TK-109 (Données : « Valider le modèle », vue client en lecture seule avec commentaires de table, impact amont « À revoir » ; contrat 3.7.0 ; migration additive des commentaires de table) | ✅ fusionné (PR #203, jusqu'à `4bf8b6f1`) ; décisions B444 à B473 |
| 024 | Suites de TK-108 et TK-109 poussées directement sur `develop` le 2026-11-13, sans numéro de ticket (80d405e5 à fa6f5a50, 498eda10, 5874ea85) : vue des zones côté client, fil, « Aller à une table », mini-carte, plein écran, migration v1 → v2 automatique | ✅ sur `develop` ; décisions B474 à B481 ; la CI de `develop` est restée rouge du 13 au 20/11 (voir « Pièges connus ») |
| 024 | TK-110 (Données en volume réel : contrat 3.8.0, `spec.data.zones`, `zone`, `search`, `fixtures.page` 25/50/100 et équivalents `clientSpace.*`, jeux générés par le bloc `generation` de `FX-*.yaml`, `data/_zones.yaml`, groupe de relecture « Relations et jeux d'exemple », `seed:planche` à 1 240 lignes, `seed:large` à 5 000) | ✅ fusionné (PR #217, `d4ded097` ; les PR #214 à #216 sont des tentatives fermées, voir « Pièges connus ») ; décisions B482 à B505 ; DESIGN §5.21, `S-spec-data` v5. **Case du sprint 024 non cochée** : les corrections de la revue visuelle Opus (carte de zone, « +N », grille, légende, champ « Aller à une table », liste à 375 px) n'ont pas été revérifiées et les 30 captures Volume réel n'ont été regardées par personne. Compris : correction de `tableRelationCounts` (339 ms → 18 ms) et override `effect` 3.22.1 (CVE-2026-121707, transitif par `@prisma/config`) |
| 025 | TK-111 (Architecture : formats `architecture/`, ids `C-`/`ADR-`, `.mmd` générés dans le commit du lot, contrat 3.9.0, `ai.proposeDeliverable` « architecture », états Prêt/Génération/Relecture, onglets Document et Composants, `SpecItemSheet` Composant) | ✅ fusionné (PR #222, `2de9b725` et `93fb73fc`) ; décisions B506 à B540 ; DESIGN §5.22 ; `packages/ui` : `DocSectionStatus`, `ProposedPageCard` variante section, `EmptyState` callout. Schéma, Flux, Décisions : TK-112 et TK-113 |
| 025 | TK-112 (contrat 3.10.0 : zones, `layout.save`, `flows.*`, `source` YAML/Mermaid équipe ; onglets Schéma et Flux ; `SequenceDiagram`, `ArchNodeCard`) | ✅ fusionné (PR #223, `78cfde4c`, `c958a208`, `a8f4e142`) ; décisions B541 à B574 ; B538 (ligne Composants vers Schéma) reportée à TK-113 (B573) ; DESIGN §5.23 |
| 025 | TK-113 (contrat 3.11.0 : `adr.list|byId`, impact amont étendu, commentaires composant/décision/flux, `clientSpace.architecture*` ; onglet Décisions, « Valider l'architecture », À revoir, vue client ; ligne Composants vers Schéma) | ✅ fusionné (PR #224, `6b5bd424`, `1700ee5e`) ; décisions B575 à B606 ; `adr.list` triée par ordre d'index et non par date (B593) ; DESIGN §5.24 |
| 025 | TK-114 (marges des encadrés pointillés portées par `ProposedPageCard`/`ProposedPageList`/`ProposalDiff`, raison de « Valider le cahier » dans le résumé de l'en-tête) | ✅ fusionné (PR #225, `a54488d9`) ; décisions B608 à B612 ; DESIGN v2.29. **Sprint 025 : quatre tickets fusionnés ; cases de DoD du sprint non cochées** (captures comparées à la planche, axe, `seed:large` : vérifiés ticket par ticket, pas de relecture d'ensemble) |
| 025 | TK-114b (« Tout reproposer » complet : segments de 600 s enchaînés, passe de couverture, tables rattachées à « Base de données » par le code, bilan du lancement) | ✅ fusionné (PR #227) ; décisions B613 à B630 ; contrat 3.12.0 ; DESIGN v2.31 ; migration `agent_launch_report` |
| 025 | TK-114c (vue par zones dès 3 zones et plus de 12 composants, liens « Dépend de » complétés par la passe de couverture, traits inter-zones, bilan « composants reliés ») | ✅ fusionné (PR #231) ; décisions B631 à B647 ; contrat 3.13.0 ; DESIGN v2.32 ; sans migration |
| 025 | TK-114d (application d'entrée pour chaque rôle, flux directs repris pour passer par elle, bilan « rôles avec application · flux repris ») | ✅ fusionné (PR #233) ; décisions B649 à B667 ; contrat 3.14.0 ; DESIGN v2.33 ; sans migration |
| 025 | TK-114e (enregistrement sans conflit global : pré-vérification côté API, sections déjà présentes écartées au triage, échec visible dans la Relecture avec « Réessayer l'enregistrement ») | ✅ fusionné (PR #236) ; décisions B668 à B678 ; contrat 3.15.0 ; DESIGN v2.34 ; sans migration |
| 025 | TK-114f (cache des lectures git par installation, dépôt et commit, frein pendant le quota, message « GitHub limite les lectures » avec « Réessayer » ; diagramme de séquence élargi, PR #238) | ✅ fusionné (PR #239) ; décisions B687 à B696 ; sans migration ni contrat |
| 025 | TK-114g (création déjà présente sur la tête : état terminal « Déjà présente dans la spec », plus de remise à relire) | ✅ fusionné (PR #240) ; décisions B697 à B705 ; contrat 3.16.0 ; DESIGN v2.35 ; migration `discard_reason` |
| 025 | TK-114h (relecture : identifiant long, le titre passe dessous au lieu d'être écrasé en colonne ; détail : l'identifiant passe à la ligne) | ✅ fusionné (branche `fix/tk-114h-identifiant-long`) ; correction directe, sans workflow |
| 025 | TK-114i (identifiants longs : liste des flux, en-têtes et fiche sans débordement ; compteur « Composants » en relecture limité aux créations pas encore enregistrées) | ✅ fusionné (branche `fix/tk-114i-affichage-architecture`) ; décisions B708 à B717 ; web et ui seuls, sans contrat ni migration |
| 026 | TK-115 (Technique : formats, six états, onglets Stack, Environnements, Document, refus des secrets, contrat 3.17.0) | ✅ fusionné (PR #245, `d048a99b`) ; décisions B718 à B767 ; 5 migrations |
| 026 | TK-116 (Technique : onglets API et Exigences, contrat généré, « Valider », contrat 3.18.0) | ✅ fusionné (PR #247, `c0775368`, déploiement staging réussi ; la #246 est une tentative fermée, commitlint) ; décisions B768 à B789 ; 1 migration. Suivis mineurs relevés en revue : erreur d'opération sans règle dont le « quand » contient « · » mal relue (bloque l'enregistrement) ; « Valider » désactivé sans raison visible en « À revoir » ; lien `?op=` périmé en vue client |
| 026 | TK-117 (Sécurité : formats `security/`, six onglets, relecture, vue client avec résumé seul, contrat 3.19.0) | ✅ fusionné (PR #249, `36d17672`) ; décisions B790 à B838 ; 6 migrations. Suivis non corrigés (B838) : rejeu d'`acceptSummary` en 409, durée de conservation écrite en texte libre (A7), livrable des `proposalIds` de `specBatch.submit` ; si `domain/roles.yaml` est illisible, les `droits-*.feature` sont réécrits avec l'identifiant du rôle. Le pied de « Données sensibles » (texte de la maquette) annonce un contrôle en CI qui n'arrive qu'avec TK-133 |
| 026 | TK-115b (retour du 2026-11-27 : aucune stack proposée sur un projet à 62 composants ; Stack demandée par couche, étapes écartées nommées au bilan du Technique et de la Sécurité, « Valider » refusé sans choix de stack, contrat 3.20.0) | ✅ fusionné (PR #252, `c572fc93`, déploiement staging réussi) ; Stack générée sur le projet de test (18 choix) ; décisions B844 à B855 ; ni migration ni dépendance. **Cause sur le staging non prouvée** : relancer « Proposer avec l'agent » après déploiement et lire le bilan ; si des réponses sont encore coupées, envisager 16 000 jetons (B844). Limites : 30 choix au plus par lancement, moins d'étapes d'opérations ; « Comparer » et « Parades » recalculent leurs groupes à chaque reprise de segment |
| 026 | TK-115c (recette du 2026-11-28 : « Choisir » refusé « la spec a changé » et écran figé ; version suivie après la Relecture, relue après un refus, « Recharger », actions sur place désactivées tant que l'index est en retard) | ✅ fusionné (PR #253, `cbd4856f`, déploiement staging réussi) ; décision B856 ; web seul ; correction directe, sans workflow |
| 026 | TK-115d (demande du 2026-11-30 : « Trancher plusieurs choix » sur la Stack, par choix, par couche ou tous, un seul enregistrement ; pas de maquette, écart consigné) | ✅ fusionné (PR #254, `7190d26d`, déploiement staging réussi) ; décisions B857 à B864 ; web seul. Suivis mineurs : deux messages non reliés pour les lecteurs d'écran ; zone défilante réduite à 375 px après un refus de version ; 403 d'un lot `stack.update` couvert indirectement |
| 026 | TK-115e (retour du 2026-12-01 : « la stack est hors du process » ; « Option retenue » en relecture, accepter tranche sur la recommandée, un choix tranché reproposé garde sa décision ; sans maquette) | ✅ fusionné (PR #255, `b5fbffc9`, déploiement staging réussi) ; décisions B865 à B869 ; API, worker, web ; contrat inchangé, ni migration ni dépendance. « Choisir » et « Trancher plusieurs choix » gardés pour les choix déjà enregistrés (retrait sur demande) |
| 026 | TK-115f (demande du 2026-12-01 : bouton de relecture sur l'écran, choix encore à trancher ; accès à la relecture sur les cinq écrans de la spec, relecture des choix enregistrés sans l'agent ; sans maquette) | ✅ fusionné (PR #256, `855070b0`, déploiement staging réussi au second essai : provider Dokploy v1.12.1 pas encore servi) ; décisions B870 à B873 ; web seul. Décisions de la relecture des choix gardées à l'écran seulement |
| 026 | TK-115g (demande du 2026-12-01 : comparaison difficile à lire en relecture ; tableau comparatif de la fiche, colonne suivant l'option cochée) | ✅ fusionné (PR #257, `b462096e`, déploiement staging réussi) ; décision B874 ; web seul |
| 026 | TK-115h (recette du 2026-12-01 : décisions restées « Proposée » après la relecture) | ✅ fusionné (PR #258, `c8e6c801`) ; décisions B875, B876 ; web seul |
| 026 | TK-115i (recette du 2026-12-01 : e-mails tranchés dans la stack, encore « À trancher » dans Environnements) | ✅ fusionné (PR #259, `3b92acdc`) ; décision B877 ; web, `SpecRowsPanel.detail`, consigne de l'agent |
| 026 | TK-115j (recette du 2026-12-01 : enregistrement très long) | ✅ fusionné (PR #260, `54896caa`) ; décision B878 ; worker seul, gain à mesurer sur staging |
| 026 | TK-115k (recette du 2026-12-01 : retrouver un élément cité depuis l'interface) | ✅ fusionné (PR #263, `afef0eae`, déploiement staging réussi) ; décision B879 ; web seul |
| 026 | Dépendance `cross-spawn` 7.1.2 (CVE-2026-137199, scan `trivy` bloquant ; surcharge dans `pnpm-workspace.yaml`) | ✅ fusionné (PR #262, `7fd6d424`) |
| 026 | TK-115l (recette du 2026-12-01 : impossible de modifier un document ; option B, éditeur de l'Idée partagé) | ✅ fusionné (PR #264, `a998fa95`, déploiement staging réussi) ; décisions B880 à B883 ; web seul |
| 026 | TK-115m (accord du 2026-12-01 : « Modifier » sur toutes les propositions en relecture) | ✅ fusionné (PR #265, `e347d835`) ; décisions B884 à B886 ; web et `ProposalReview` |
| 026 | TK-117b (recette du 2026-12-06 : la conservation des données sensibles devait être proposée par l'agent) | Fusionné (PR #266) ; décision B887 (remplace A7, B796, B821) ; schéma des propositions, consignes de l'agent, API (refus du lot retiré), web ; ni contrat, ni migration |
| 026 | TK-143 (demande du 2026-12-06 : une minute par enregistrement ; écriture différée, serveur : instantané provisoire en base, commit groupé en arrière-plan, ADR 0024) | Serveur livré en trois lots (A lectures et migration, B `spec-apply`, C `spec-commit` groupé, double tête, attentes, contrat 3.21.0), fusionné (PR #267) ; décisions B888 à B900. Reste (ticket suivant) : purge des blobs orphelins ; test d'intégration du groupe coupé par `idea.version.tag` ; l'attente des lots (`SettledWait`) compte le projet, pas la branche |
| 026 | TK-144 (écriture différée, écran : plus d'attente de l'index, indicateur de synchronisation, bandeau d'échec) | PR ouverte (branche `feat/tk-144-ecran-sync`) ; décisions B901 à B909 ; captures `S-features/sync-*` à produire ; recette à l'écran à faire par l'utilisateur |
| 032 | TK-130 (retrait de l'exécution d'agents par Koklo : adaptateur, quotas et leurs tests supprimés, machine d'étapes gardée, ADR 0023, ADR 0014 « remplacée ») | ✅ fusionné (PR #250, `74cc41ae`, déploiement staging réussi) ; décisions B839 à B843 ; ni contrat, ni migration, ni écran. Signalé, non corrigé : `.project/loop/claude-invoke.sh` (boucle de développement, hors produit) ; 4 ancres cassées et ADR 0012, 0013, 0017 à 0022 absentes de l'index d'`architecture.md` |

Tickets en cours : TK-144 (PR ouverte) ; recette du sprint 026 en cours par l'utilisateur. **Demander à
l'utilisateur avant d'ouvrir TK-63** (puis TK-64, TK-65).
Restent la recette staging du sprint 026 et ses cases (TK-115b compris), à cocher après elle seulement.

Signalé à l'utilisateur, non corrigé : cartes « Bientôt disponible » de la vue d'ensemble pour des livrables remplis ;
test instable `apps/worker/test/reconcile-stuck-batches.integration.test.ts` (état du job lu « active » puis
« completed », CI de `develop` rouge une fois le 2026-11-27, verte à la relance).

Recette staging du sprint 026 (maquettes 14 et 15), à faire. Les écrans n'ont jamais tourné contre la vraie API ni un
vrai modèle : « Choisir », feuilles, effacement d'« Accès », refus d'un secret, préremplissage, commentaires, relecture
puis enregistrement, onglets API et Exigences, contrat généré, « Valider » et ouverture de Sécurité puis de Design,
vues client, contact d'incident. Au déploiement : api, worker et web ensemble, migrations, `KOKLO_ENCRYPTION_KEY`
dans le worker. Connu : le détecteur de secrets laisse passer `api_key=valeur` en minuscules et « NOM : valeur » sans
préfixe connu ; pas de « Modifier » en relecture ; segmenté Fiche · YAML de 26 px à 375 px ; identifiant NFR-nnn déduit
de la position en relecture. À relire par un juriste avant la production : durées de conservation et contact
d'incident.

Interdit pour l'instant : le lot 12 (`23-Lot12Tickets`). Questions ouvertes pour l'utilisateur : A1, B16 (`questions.md`).

## Règles de l'utilisateur (ne pas redemander)

- **2026-12-06, principe produit** : par défaut, l'agent préremplit tout ce qu'il peut proposer, valeurs de conformité comprises (ex. durées de conservation selon le RGPD) ; l'humain relit et décide en dernier. Ne plus laisser un champ vide « à saisir par l'humain » par prudence : proposer une valeur par défaut justifiée par une convention, relue en relecture (B887).
- **2026-11-27 au soir** : le mandat ci-dessous est suspendu. Arrêt après TK-117 demandé, puis, après redémarrage du
  poste, « tu peux continuer » (lu : finir TK-117 et TK-130, demander avant le ticket suivant).
- **Mandat du 2026-11-27** : livraison continue du sprint 026 sans l'utilisateur (TK-115 fusionné, PR #245, `d048a99b` ;
  puis TK-116, TK-117, recette staging, cases du sprint), avec vérification de chaque déploiement. **S'arrêter avant le
  Design (sprint 027, TK-118 et suivants)** : brainstorming préalable avec l'utilisateur sur les maquettes, l'interface et un
  format d'écran portable et partageable (idée : rendu HTML/CSS annoté dans le dossier spec).
  Complément du même jour : une fois TK-117 validé, avancer sur les sprints suivants **sans TK-118 ni aucun travail de
  maquettage ou d'écran du Design** (ni les tickets qui en dépendent). Lot 12 toujours interdit.
- Autonomie : fusion vers `develop` autorisée quand la CI est verte (`gh pr merge N --rebase --delete-branch`).
  **Historique linéaire** (demande du 2026-11-12, imposé par la protection de `develop`) : jamais de merge de
  `develop` dans une branche. Une branche en retard se rebase (`gh pr update-branch N --rebase`) ou se recrée depuis
  `develop` par cherry-pick, sans push forcé. Les PR empilées sont rejouées sur `develop` après la fusion de leur base. Une
  question ouverte ne bloque pas : lecture la plus prudente conforme aux passations, consignée dans `questions.md`
  (« Décidée en autonomie le AAAA-MM-JJ : … »).
- Maquettes de `docs/refonte/maquettes/` : elles font foi (`pnpm maquette NN`). Composant ou variante absent →
  `packages/ui` (tests, galerie `/dev/ui`, ligne DESIGN.md), jamais de style local dans `apps/web`.
- Bibliothèque : shadcn/ui sur Radix (comportement) + Tailwind. **Une seule famille d'icônes : Material Symbols**, par le
  registre fermé (`pnpm icons:generate`). Pas de Sonner : les toasts utilisent Radix Toast. Aucune dépendance sans ADR.
- Incohérences entre planches : valeur majoritaire des planches récentes (B143) ; choix de l'utilisateur B144
  (segmenté actif neutre sans violet, titres des Réglages à 20 px, `wand_stars` pour les actions de l'agent,
  `smart_toy` pour l'Assistant).
- Données en UE (A5, 2026-11-08) : interrupteur par projet « Les données de ce projet restent dans l'UE » (owner,
  admin) ; activé, OpenRouter n'est jamais appelé pour ce projet. Livré avec TK-93, qui complète le critère 1 de TK-98.
- Découpage de l'espace Idée : TK-89 n'affiche ni agent, ni Synthèse, ni jauge, ni « Passer au cadrage » (pas de bouton
  mort) ; ils arrivent avec TK-90 et TK-91. L'Assistant de cadrage actuel et le brief sont retirés au sprint 022.
- Tout en français ; jamais le nom du fournisseur d'IA dans l'interface ; aucune donnée réelle ni secret ; WCAG 2.2 AA,
  375 px, axe sans violation. Ne jamais cocher une case du sprint sans que chaque critère soit vérifié.
- Dépôts de spec v1 (2026-11-13, C4) : **migration automatique**. Un lot qui écrit des Données sur un dépôt encore en `spec_version: 1` le migre en v2 dans le même commit (B474, `apps/worker/src/spec-write/auto-migrate.ts`).
- Lecteur de diagramme (2026-11-13, TK-108) : **SVG maison** dans `packages/ui` (`DiagramViewer` partagé par les lots 6,
  7 et 9 ; `SequenceDiagram` à part) ; placement automatique sans `_layout.yaml` par **`@dagrejs/dagre`**, seule
  dépendance ajoutée (ADR avec TK-108) ; React Flow et rendu Mermaid écartés (fidélité aux maquettes, accessibilité,
  lot 7 hors de leur usage). API générique dès TK-108 : **types de nœud libres** et **groupes imbriqués** (cadres qui en
  contiennent d'autres, placés par dagre en mode `compound`), prévus mais non construits tant qu'aucun écran ne les
  demande. Usage futur visé : diagramme d'infra (hors périmètre tant qu'il n'a ni maquette ni accord de l'utilisateur).
- Maquette 11, volume réel : la zone détaillée **« Prise de rendez-vous »** fait foi pour toute zone ouverte ; les autres
  zones de la planche (grille 210 px, champs factices) sont du remplissage de démonstration, à ne pas reproduire.
- Jamais de commit de `.project/`, jamais `--no-verify`, jamais d'amend, jamais de push direct sur `develop`.

## Économie de jetons (demande du 2026-11-08)

- **Une session par ticket** : après chaque fusion, mettre à jour ce fichier, puis l'utilisateur fait `/clear`. Tout
  ce qu'il faut savoir est ici, dans le vault (sprints) et dans `questions.md`.
- **Workflow seulement pour les gros tickets** (base + contrat + écran). Petit ticket (correctif, composant, test) :
  directement, sans workflow, ou un seul agent Sonnet.
- Sous-agents en Sonnet par défaut (`/config`, modèle des sous-agents). **Revue visuelle : toujours Opus** (choix de
  l'utilisateur le 2026-11-08).
- Sorties de commandes toujours tronquées (`| tail -40`, `grep` ciblé) ; ne pas relire un fichier déjà lu.
- **Relancer `pnpm lint` après chaque correction, même d'une ligne**, avant de pousser : chaque tour de CI coûte
  30 minutes (deux tours perdus sur TK-89).

## Méthode d'un ticket

1. `git fetch && git checkout -b <type>/tk-NN-<sujet> origin/develop` ; copier le fichier du sprint du vault avant
   d'y toucher.
2. Gros ticket : `Workflow({ name: "koklo-ticket", args: { tk, branch, sprint: "sprint-NNN.md", date, sensitive, ui,
   notes } })` (script `.claude/workflows/koklo-ticket.js` : analyse → 1 à 3 lots → revue code (+ sécurité si
   `sensitive`) et revue visuelle en un seul tour → un tour de correction, revue de code seule rejouée ; si
   `visualFixedUnchecked`, regarder soi-même les captures régénérées des états cités). `notes` : périmètre des lots, dépendances autorisées,
   hors périmètre. Coupure réseau : relancer avec `resumeFromRunId` et les mêmes `args` (les agents finis sont rejoués
   depuis le cache).
   - `args` est un **objet complet**, jamais `"TK-NN"` : `ui` (booléen) vaut `true` dès que la ligne du ticket a une
     « Maquette : », sinon l'analyse saute l'inventaire de la maquette et la revue visuelle n'a pas lieu (TK-90 : branche
     `undefined`, travail fait sur `develop`, 13 écarts trouvés après coup). Le script refuse désormais un `args` incomplet.
   - Créer la branche **avant** le lancement.
   - Ticket qui réunit base + contrat + flux + plusieurs composants + écran : proposer de le scinder en deux tickets
     (serveur, puis écran) plutôt qu'un seul workflow de 3 h.
   - Corrections après une revue visuelle (leçon de TK-90, 6 tours) : chaque demande de correction exige aussi de
     vérifier le clavier, Échap, le focus et l'axe de l'élément touché, et de relancer le spec e2e complet de l'écran,
     pas seulement le point corrigé (F1 → F14 → F15/F16 → F17 : chaque correctif a créé l'écart suivant). Après deux
     tours ciblés, faire une revue finale large de l'élément au lieu d'un nouveau tour étroit.
3. Repasser derrière le workflow, ce que les revues laissent passer :
   - style recopié dans `apps/web` au lieu d'un composant `packages/ui` ;
   - test qui ne prouve pas le critère (ex. aller-retour testé sur des pages vides) ;
   - captures exigées « chaque état en clair, sombre et 375 px » : toutes produites ;
   - appels réseau refusés en boucle (ex. présence pour un rôle en lecture seule).
4. Verrous locaux (machine légère, le poste gèle sous la charge, décision du 2026-11-12) : **aucune suite complète en
   local**, la CI les fait. Seulement `pnpm lint` ; `pnpm --filter <paquet> typecheck` pour chaque paquet touché (tests
   compris) ; les fichiers de test touchés et les tests de garde (`vitest run <fichiers> --maxWorkers=2`) ; au plus le
   spec Playwright de l'écran (`--workers=1`) ; `.github/scripts/commitlint-local.sh`. Une commande à la fois.
   Tests de garde qui ont cassé la CI de TK-102 : `contract-schema-parity` (champ ajouté à un schéma d'entité), tests
   qui importent une aide modifiée de `apps/api/test/helpers/`, seuil de couverture d'un paquet quand un fichier source
   nouveau n'a pas de test, et le typecheck des fichiers de test.
5. Captures : l'e2e web réécrit **toutes** les captures. `python3 docs/refonte/outils/trier-captures.py --seuil 400
   --garder <écrans du ticket>`, puis regarder les plus gros écarts restants (souvent le survol de la souris ou une heure
   relative) avant de commiter.
6. Push, PR vers `develop` (corps en français, vérifications réellement faites), attendre la CI ; rebase si `develop`
   a bougé (protection stricte) ; fusion ; cocher le sprint avec la PR et le SHA ; mettre à jour la section « État ».

## Pièges connus

- Commits : en-tête de 100 caractères au plus (commitlint en CI). Lancer `.github/scripts/commitlint-local.sh` avant le
  push ; un `git commit --amend` est bloqué par le garde shipyard, et le push forcé est exclu : on recrée la branche par
  `cherry-pick -n` + commit (le shell est zsh : tableaux indexés à partir de 1). TK-104 : PR #192 remplacée par la #193.
- Changer la vue d'un rôle (TK-104 : business passe en vue client) casse les e2e d'autres écrans qui l'utilisent
  (`e2e/tests/r2-journeys.spec.ts` T7). Chercher le rôle dans `e2e/tests/` avant de pousser.
- `@koklo/ui` est consommé par `dist` : `pnpm --filter @koklo/ui build` avant les tests web, et pas pendant qu'une
  suite Playwright web tourne.
- Les e2e laissent `e2e/playwright-report/` : `biome ci` du paquet `e2e` le lint et échoue (3 700 erreurs). Le
  supprimer avant `pnpm lint`.
- e2e racine sur la vraie pile (Postgres en Compose, API, worker, web) : `pnpm e2e` lance tout ; pour un seul fichier,
  copier `e2e/scripts/run.ts` en ajoutant le fichier et `--workers=1` aux arguments de `playwright test`, puis supprimer
  la copie.
- Captures : comparer en RGB ; `getbbox()` sur une image RGBA ne regarde que l'alpha.
- Un test qui parcourt le contrat oRPC doit descendre dans les sous-groupes (ex. `idea.page`).
- CI `ci` : les tests de migration du paquet `db` partagent le CPU avec les suites api et web (`turbo run test`) ; la suite `db` dure ~21 min sur la CI contre ~4 min en local. Sous charge, leurs délais de 180 s expiraient (develop rouge après TK-90, PR #158 deux fois). Délais portés à 600 s (TK-91). Si ça revient : `--concurrency=2` dans `ci.yml`.
- CI `ci` : `features-long-list.test.tsx` (anti-rebond de la recherche, « expected 5 to be less than 5 ») est sensible à la charge du runner ; une relance du job suffit (TK-92). Ne pas oublier qu'un test unitaire d'API peut dater d'avant une correction de revue : lancer `pnpm --filter @koklo/api exec vitest run src` en entier avant de pousser, pas seulement les fichiers du lot.
- Une PR bloquée en « queued » : annuler l'exécution CI périmée (`gh run cancel`) qui occupe la file.
- Création de projet (TK-93 lot C) : l'état de la création vient du serveur (`project.cards` → `creation`, `project.creationStatus`) ; ne jamais réintroduire de marqueur `sessionStorage` ni d'appel à `repo.createSpec` pour un nouveau projet (seule la page Fonctionnalités d'un projet sans dépôt le garde). Une création `skipped` (`no_account`) garde sa carte tant que le dépôt n'existe pas (B311). Les e2e de la création pilotent le faux API par `creation`, `creationSeed`, `retryTo` (`apps/web/e2e/support/stub-spec-repo.ts`).
- TK-93 : le workflow a duré ~3 h 20 (3 lots) et la CI `ci` ~60 min sous charge. Non vérifié : `KOKLO_ENCRYPTION_KEY` injecté au service worker par `.deploy/manifest.yaml` (secret `generate` global supposé) ; à contrôler au premier déploiement staging. Après un rebase, relancer lint, typecheck et la suite web avant le push forcé.
- TK-99a : non vérifié, `KOKLO_ENCRYPTION_KEY` et les clés d'IA injectés au service worker par `.deploy/manifest.yaml` (le worker déchiffre les clés BYOK comme l'API) ; à contrôler au premier déploiement staging. Le moteur réel du worker (`createAiEngine`) n'est couvert que par la compilation et `ai-persistence` côté API, pas par un lancement de bout en bout. Une proposition dont le lot de spec a échoué reste verrouillée par `appliedBatchId` (B315 h), à traiter avec TK-99b. `proposal.decide` lit puis écrit sans verrou de ligne : course étroite avec `specBatch.submit`, sans fuite ni écriture dans la spec.
- e2e `proposals.spec.ts` « 400 propositions… défilement sans tâche longue » : sensible à la charge de la machine (échoue dans la suite complète, passe seul 2/2) ; le relancer seul avant de conclure (TK-99b).
- Espace fonctionnel : quand des propositions attendent, la page ouvre d'office la relecture (`?view=review`, `use-proposals.ts`). Un e2e qui vise la liste clique d'abord « Quitter la relecture » (TK-105).
- Un spec e2e racine écrit sans être lancé (machine légère) échoue presque toujours au premier tour de CI : lire l'`error-context.md` de l'artefact `playwright-report` (`gh run download <run> -n playwright-report`) plutôt que deviner.
- `.github/scripts/commitlint-local.sh` avant **chaque** push, y compris un correctif d'une ligne (TK-105 : en-tête de 101 caractères, PR #196 recréée en #197).
- `apps/web/e2e/features.spec.ts -g client` : 6 échecs locaux déjà présents sur `develop` (vue client « Aucune fonctionnalité à afficher », `unavailable-client`, `feature-sheet-client`, `repo.list`, AC-48-28), constatés le 2026-11-13 pendant TK-107 ; la CI ne les signale pas. À examiner dans un ticket de correction.
- Garde `apps/web/test/lot0-guards.test.ts` (CA5) : tout `h3` porte `text-subsection-title` ou `sr-only`, tout `SheetTitle` avec classe `text-section-title` ou `sr-only`. Un libellé de section en petites majuscules (« Relations », « Liens ») est un `span` qui étiquette sa `section`, pas un `h3`. Les workflows l'oublient : lancer ce test avant de pousser un écran.
- TK-110 : quatre PR pour un seul ticket (#214 à #217), toutes à cause de commitlint, qui contrôle **chaque** commit de la PR (la fusion est un rebase, les messages restent tels quels) : titre de 108 caractères (#214, #215), puis ligne de corps de plus de 100 caractères (#216). Sans amend ni push forcé, la seule issue est de rejouer la série par cherry-pick sur une nouvelle branche et de recréer la PR, ce qui relance toute la CI (~12 min). Lancer `.github/scripts/commitlint-local.sh` **avant le premier push** d'une série de commits, corps compris, et entourer d'un retour à la ligne chaque ligne de corps.
- TK-110 : un test de chronomètre rouge en CI (`spec-data-tables`, « première page sous 300 ms ») signalait une vraie lenteur, pas du bruit : `tableRelationCounts` (`packages/db/src/spec-entity-queries.ts`) rejouait l'expansion JSON des relations de toutes les tables pour chaque table de la page (sous-requête corrélée sur une CTE non matérialisée). Mesurer en local sans couverture, requête de base et page de 1 ligne comme références (21 ms, 18 ms, contre 339 ms pour 50 lignes), avant de relâcher un seuil. Le CI `tests (api-3)` était rouge sur `develop` depuis le 13/11 ; une relance du job n'y changeait rien.
- Commits poussés directement sur `develop` (80d405e5 à fa6f5a50) : contraire à la règle « jamais de push direct sur `develop` » ; ils ont laissé la CI de `develop` rouge une semaine sans que personne ne la regarde. Avant de lancer un ticket, lire `gh run list --branch develop --workflow CI` : une base rouge se diagnostique d'abord.
- Gates locales : le verrou `~/.claude/bin/gate.sh` est partagé entre sessions et un seul projet (une boucle de transcription du projet hyperframes-studio) l'a tenu plus d'une heure ; `gate.sh` abandonne alors avec « verrou non obtenu » après une longue attente et la commande ne s'est pas exécutée (vérifier la sortie, un `exit 0` du `tail` masque l'échec). Les commandes légères (Biome sur un fichier, `pnpm install --lockfile-only`) peuvent se lancer directement avec `nice`.
- Playwright sans le headless shell : lancer avec `PLAYWRIGHT_CHANNEL=chrome` ; les captures existantes sortent alors avec un rendu différent, ne restaurer (`git checkout`) que celles qui ne devraient pas bouger (B504, 52 captures restaurées pour TK-110).
- Biome : une ligne de test de plus de 100 caractères passe en `pnpm --filter … typecheck` mais échoue à `pnpm lint` ; `apps/web/node_modules/.bin/biome ci --config-path=../.. <fichier>` depuis `apps/web` vérifie un seul fichier.
- TK-111 : le seed `seed:planche` ajoute désormais 80 propositions d'architecture (livrable `architecture`) au projet de la planche. Tout test qui compte `agent_proposals` de ce projet filtre `deliverable = 'functional'` (CI : `client-space-volume`, e2e `volume-reel`). Un nouveau genre ou compteur d'enum oblige à mettre à jour les tests de migration de `packages/db` (`idea-migration` : liste des suffixes appliqués ; `suggestions-fixtures` : `COUNTER_NAMES_AFTER`) : lancer ces deux fichiers avant de pousser.
- TK-112 : les workflows annoncent « builds ok » sans avoir lancé le build de l'API ; la CI a refusé `readableHead` (TS2883, type de retour inféré non nommable). Après tout nouveau fichier de service exporté, lancer `pnpm --filter @koklo/api build` (par `gate.sh`). Autre piège : les tests de `packages/ui` écrits avant le composant recopient la mauvaise valeur (file de tâches à 14 px au lieu de 10 px) ; vérifier chaque valeur contre `pnpm maquette 13`. Le garde `lot0-guards` impose `text-section-title` aux `h2` d'écran.
- TK-113 : les workflows laissent passer des fonctions de plus de 50 lignes dans `apps/web` (Biome `noExcessiveLinesPerFunction`, 2 en CI) : lancer `pnpm lint` en entier, pas seulement les fichiers touchés. Une action présente à la fois dans l'en-tête et dans un bandeau (« Proposer les mises à jour ») donne deux boutons de même nom : les tests web utilisent `findAllByRole`. Un e2e `volume-reel` rouge avec « Target page, context or browser has been closed » et des tests « did not run » est un incident de runner : `gh run rerun <id> --failed` avant de chercher dans le code.
- TK-114b : un job de suite d'`agent-propose` peut se perdre si le processus meurt entre `store.handoff` et `enqueue` (`settle`) : le lancement reste `running`, `handoff_at` posé, sans job ; seule la détection par battement le rattrape (B630). Les nouveaux fichiers du worker ont leur test propre (`call`, `zones-pass`, `coverage-pass`, `store-report`, `jobs/agent-propose`), banc commun `apps/worker/test/support/propose-run.ts`.
- TK-114d : un champ ajouté à un schéma de `packages/schema` change `schemas/*.schema.json` ; `pnpm --filter @koklo/schema schemas:generate` échoue (références.ts, syntaxe non supportée en mode strip) : utiliser `node --experimental-transform-types scripts/generate-schemas.ts` depuis `packages/schema`. Un bump de version du contrat oblige à mettre à jour les assertions de version courante de `packages/contract/test` (14 fichiers pour 3.14.0) ; lancer `vitest run` du paquet contract avant de pousser.
- TK-114e : `apps/worker/test/spec-read.test.ts` n'admet que `spec-read/read-spec.ts` et `agent-propose/doc-sections.ts` comme appelants de `readFile` du port ; tout nouveau lecteur git du worker doit passer par `readSpecFiles` ou être ajouté à cette garde. Lancer `vitest run test/spec-read.test.ts` du worker avant de pousser.
- TK-114g : toute nouvelle migration s'ajoute à la liste des suffixes de `packages/db/test/idea-migration.test.ts`, et les tests « down » des migrations antérieures annulent d'abord les suivantes (de la plus récente à la plus ancienne). Lancer ces fichiers avant de pousser.
- TK-114f : toute lecture git au commit indexé passe par `cachedGitReads` (`@koklo/github`, `GitReadCache` : un par processus, `GIT_READ_CACHE` dans l'API, une instance dans `worker.ts`), jamais par `provider.readFile` direct ; clé = installation + propriétaire + dépôt + SHA complet (une branche n'est jamais servie par le cache) ; un quota épuisé freine l'installation jusqu'à l'échéance (60 s sans délai, 1 h au plus). Ordre de grandeur des appels GitHub — avant : chaque affichage du Schéma ≈ 5 appels (layout, 2 zones, source, fiche) ; Document = 2 + N sections (≈ 22 pour 20) ; chaque flux ouvert 1 à 2 ; agent 2 + ≤ 100 par lancement ; indexation de chaque commit 3 + F fichiers de spec (centaines). Après : par commit et par processus, l'arbre 2 appels une fois, 1 appel par blob nouveau dans l'heure, 0 pour un fichier absent ou un affichage répété ; un commit qui change k fichiers coûte 3 + k à l'indexation ; pendant un quota épuisé, 0 appel jusqu'à l'échéance. Dans un faux de test, un fichier modifié sans changer de SHA de commit triche avec le cache : écrire un nouveau commit.
- TK-114g : une création déjà présente sur la tête est rejetée par le serveur avec `discard_reason = 'already_present'` (état terminal, B697 à B704), à l'enregistrement (`precheckBatch`) **et** à la lecture de `proposal.list` (réglage avant les comptes, lancement terminé seulement, toute erreur de lecture git → rien réglé). Côté web, `skipped[].outcome` est facultatif : absent vaut « remise à relire » (serveur antérieur à 3.16.0) ; `rejected` des groupes ne compte que les rejets humains, les déjà présentes sont dans `alreadyPresent` (absent = 0). Toute garde qui teste `status === "rejected"` doit d'abord écarter `discardReason`. Les e2e du mode `architecturePresent` (`stub-proposals.ts`, `stub-save-failed.ts`) servent de modèle ; ne pas tester `getByRole("alert")` à nu (annonceur de route de Next) mais filtrer par texte.
