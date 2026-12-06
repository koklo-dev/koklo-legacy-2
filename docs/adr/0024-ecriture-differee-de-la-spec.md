---
doc_version: 0.1.0
status: accepted
last_reviewed: 2026-12-06
covers_commit: e347d835
---
# 0024 — Écrire la spec d'abord en base, la commiter dans git en arrière-plan

- **Statut** : accepté le 2026-12-06 (demande de l'utilisateur) ; mis en œuvre par TK-143 (serveur, lots A à C livrés le 2026-12-06 ; purge des blobs orphelins restante) et TK-144 (écran)
- **Date** : 2026-12-06
- **Décideurs** : l'utilisateur (demande pendant la recette du 2026-12-06), developer

## Contexte
Toute modification de la spec suit aujourd'hui une chaîne synchrone, du point de vue de l'écran :

1. l'API contrôle le lot, l'enregistre (`spec_write_batches`, `queued`) et dépose un job `spec-write` (file pg-boss
   `key_strict_fifo` par branche) ;
2. le worker relit chez GitHub la tête, la liste des fichiers et les fichiers de la spec (cache par SHA depuis TK-115j),
   calcule le plan (`planBatch`, pur), puis écrit **un commit** (5 appels à l'API Git) ;
3. GitHub renvoie un webhook `push` ; le job `webhook-delivery` relit la tête et les fichiers du nouveau commit et
   **réécrit tout l'index** (`spec_snapshots`, `spec_entities`, tables dédiées), puis déplace `spec_heads` ;
4. le navigateur relit l'état du lot (1,5 s puis ×1,5 jusqu'à 5 s, 60 s au plus), puis `spec.head` toutes les 2 s
   (30 s au plus) et toutes les 5 s (2 minutes au plus) jusqu'à ce que l'index ait rattrapé le commit.

Relevé sur le staging : 30 à 45 s entre l'envoi et le commit pour 69 à 121 opérations (B878), et jusqu'à une minute
par clic pendant la recette du 2026-12-06. Les écrans désactivent les actions sur place tant que l'index est en retard
(TK-115c) : on ne peut pas enchaîner. L'utilisateur : « les clients sont venus de l'instantanéité ».

Ce qui existe déjà et qu'on garde : les lots en base, la sérialisation par branche (la file est le verrou), un planner
pur qui transforme des fichiers et des opérations en changements de fichiers, un index par instantané avec une tête
de branche qui pointe un instantané, et un seul point de lecture de la tête dans l'API (`SpecHeadResolver`).

La vision (§5.1, §5.2) impose : la spec est versionnée dans git ; toute modification passe par l'API et devient un
commit du bot par lot ; aucun client n'écrit les fichiers ; les écritures sont sérialisées par branche. Elle décrit
l'index comme une « projection de git ».

## Options envisagées
| Option | Avantages | Inconvénients |
|--------|-----------|---------------|
| A. Garder la chaîne, l'accélérer (indexer dans le job d'écriture, cache chaud, attentes plus courtes) | Petit changement ; l'index reste une projection exacte de git | Chaque clic attend encore GitHub (commit : 5 appels, plusieurs secondes) ; pas de rafale |
| B. Mise à jour optimiste dans le navigateur seulement | Rien côté serveur | Un rechargement, un autre onglet ou un collègue voient l'ancienne valeur ; les erreurs arrivent une minute plus tard ; état divergent par onglet |
| C. **Écriture d'abord en base** : le worker applique le lot à un instantané provisoire de l'index (fichiers en base, planner existant), la tête de branche le pointe aussitôt ; un second job commite dans git, en arrière-plan, tous les lots appliqués en un seul commit | Valeur visible par tous en ~1 s ; rafale possible ; un commit pour N clics ; plus aucune lecture GitHub pour planifier ni pour afficher une fiche | L'index montre un état pas encore dans git ; il faut un retour arrière quand un commit échoue ; stockage des fichiers en base ; migration |
| D. Postgres devient la source de vérité, git un export | Le plus rapide et le plus simple à lire | Contraire à la vision §5 (spec versionnée dans git, éditable hors Koklo, adoption de dépôts existants) |

## Décision
**Option C.** Git reste la source de vérité de la spec ; Postgres porte en plus les modifications **appliquées mais
pas encore commitées**, visibles de l'équipe, jamais du client.

### 1. Les fichiers de la spec en base
- `spec_blobs(organization_id, repo_id, sha, content)` : contenu des fichiers, adressé par son SHA de blob git
  (dédoublonné entre instantanés).
- `spec_snapshots.files` (JSONB, `{ chemin: sha }`) : l'arbre complet de l'instantané (spec, documents, parcours).
- Rempli par toute indexation (webhook, réconciliation) et par toute application de lot. Un instantané ancien sans
  arbre est complété à la première application (lecture GitHub une fois, puis plus jamais).
- Les lecteurs de l'API au commit indexé (`committedReads` : fiche YAML, sections du document, composants) lisent
  l'arbre de l'instantané en base, GitHub seulement à défaut.

### 2. Instantanés provisoires et double tête
- `spec_snapshots.commit_sha` devient facultatif ; un instantané provisoire porte `pending = true`, `batch_id` (le
  dernier lot appliqué) et `parent_snapshot_id`.
- Sa **révision** (ce que le contrat appelle `commitSha` et `baseSha`, 40 caractères hexadécimaux) est une empreinte
  provisoire, `sha1("koklo-pending:" + batchId)`. `spec.head` dit en plus `pending` (et la révision commitée) pour que
  l'écran ne lie jamais une révision provisoire à GitHub.
- `spec_heads.snapshot_id` pointe l'instantané le plus récent (provisoire compris) ; nouvelle colonne
  `spec_heads.committed_snapshot_id` : le dernier instantané présent dans git.
- `SpecHeadResolver` lit la tête de travail pour l'équipe et la tête commitée pour `clientSpace.*`, les liens de
  revue client et tout ce qui doit viser un commit réel (B889).

### 3. Appliquer (rapide, par branche)
`specBatch.submit` ne change pas pour l'appelant : contrôles de l'API, lot `queued`, job `spec-apply` dans la file
par branche (le verrou). Le worker :
1. charge l'arbre de la tête de travail depuis la base (aucun appel GitHub) ;
2. contrôle `baseSha` : un lot n'est périmé que si **un autre auteur** a appliqué un lot depuis sa base (les lots du
   même auteur s'enchaînent en rafale) ;
3. appelle `planBatch` tel quel ;
4. écrit l'instantané provisoire (blobs nouveaux, arbre, lignes d'index) et déplace `spec_heads.snapshot_id`, dans une
   transaction ; les lignes des fichiers inchangés sont recopiées de l'instantané parent par `INSERT … SELECT` ;
5. passe le lot à `applied` (nouvel état, entre `queued` et `committed`) et réveille le job de commit de la branche.

Objectif : `applied` en moins d'une seconde et demie après l'envoi, à mesurer sur le staging.

### 4. Commiter (en arrière-plan, groupé)
Job `spec-commit`, un seul à la fois par branche (même clé de file que `spec-apply`, après lui), déclenché avec un
court délai de regroupement (2 s) :
1. prend tous les lots `applied` de la branche, dans l'ordre ;
2. lit la tête git (1 appel) ; si elle est encore celle de `committed_snapshot_id`, écrit **un seul commit** avec la
   différence d'arbres entre l'instantané commité et le dernier provisoire, sans relire aucun fichier : un trailer
   `Koklo-Ops:` par lot, l'auteur de chaque lot en `Co-authored-by` ;
3. sur succès : les lots passent `committed` avec le SHA, le dernier instantané provisoire devient l'instantané de ce
   commit (`commit_sha` posé, `pending = false`), `committed_snapshot_id` le pointe, les provisoires intermédiaires
   sont purgés ; un tag (`idea-vN`) se pose après, comme aujourd'hui ;
4. si la tête git a bougé hors de Koklo : la nouvelle tête est indexée comme un push, puis chaque lot appliqué est
   **rejoué** sur elle (ce sont des opérations, pas des fichiers figés) ; un lot qui ne passe plus devient `conflict`,
   les suivants sont rejoués sans lui et la tête de travail est reconstruite ;
5. panne transitoire du fournisseur : nouvel essai avec délai croissant, les lots restent `applied` (visibles, « en
   attente de GitHub ») ; panne définitive : lots `failed`, tête de travail ramenée sur la tête commitée, puis
   reconstruite avec les lots restants.

### 5. Webhook et réconciliation
- Un `push` dont le SHA a déjà un instantané (commit de Koklo) ne fait que confirmer la tête commitée ; il ne déplace
  jamais la tête de travail en arrière tant que des lots sont appliqués et pas commités.
- Un `push` étranger pendant que des lots attendent déclenche le rejeu du §4.4.
- La passe P4 de la réconciliation (têtes) suit la même règle.

### 6. Ce qui attend le commit
« Valider le cahier », une version (`idea-vN`), la vue client et toute revue client visent un commit réel : l'API
attend la fin des lots appliqués de la branche (borne de 60 s) avant d'agir, ou les ajoute à la file, qui les traite
après eux.

## Conséquences
- **Plus facile** : l'écran voit la valeur en ~1 s et on enchaîne les modifications ; N clics font un commit ; les
  fiches et le planner ne lisent plus GitHub (fin des quotas de lecture en usage normal, TK-114f) ; l'historique git
  garde un commit par rafale, avec chaque lot tracé par son trailer.
- **Plus difficile** : l'index n'est plus une projection exacte de git tant que des lots attendent ; la vision §2
  (« INDEX de la spec, projection de git ») se lit désormais « projection de git, plus les lots appliqués en
  attente » ; un échec de commit doit défaire des valeurs déjà vues, ce que l'écran doit dire clairement (TK-144).
- **Stockage** : le contenu des fichiers vit aussi en base (dédoublonné par SHA de blob) ; purge des blobs qu'aucun
  instantané ne référence plus, dans la réconciliation.
- **À maintenir** : tout nouveau lecteur de la spec passe par `SpecHeadResolver` et choisit sa tête (travail ou
  commitée) ; tout nouveau type d'opération reste dans `planBatch` (pur), sans lecture réseau ; un lot n'est jamais
  commité dans un autre ordre que celui de son application.
- **Hors périmètre** : l'édition simultanée fine (deux personnes sur la même entité) reste réglée par la périmption
  `baseSha` entre auteurs ; les change requests de l'itération (après `baseline-0`) gardent leur propre flux.
- **Remplace** la portée de B856 et TK-115c côté écran (attendre l'index) une fois TK-144 livré.

## Preuves
- Code lu le 2026-12-06 sur `develop` (`e347d835`) : `apps/worker/src/spec-write/execute.ts` (lecture, `planBatch`,
  `writeCommit` en 5 appels), `packages/github/src/ops/git-data.ts`, `apps/worker/src/webhook/push.ts` et
  `index-writer.ts` (réindexation complète par commit, instantané déjà connu → simple déplacement de tête),
  `apps/api/src/spec-read/spec-head-resolver.ts` (seul résolveur de tête), `apps/api/src/spec-data/committed-file.ts`
  (seul point de lecture git au commit dans l'API), `apps/web/src/lib/feature-tracking.ts` (rythmes d'attente).
- Mesures : B878 (30 à 45 s pour 69 à 121 opérations, staging, 2026-12-01) ; à refaire étape par étape dans TK-143
  (prise du job, application, commit, confirmation) avant et après.
