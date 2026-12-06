---
title: Relire et compléter le cahier technique
audience: functional
doc_version: 0.3.0
status: draft
last_reviewed: 2026-12-06
covers_release: unreleased
sources: []
covers_commit: c2322e2c
---
# Relire et compléter le cahier technique

**Pour qui** : les **Propriétaires**, **Administrateurs** et **Développeurs**. Le **Designer** lit l'écran sans rien modifier ; le **Client** et le **Business** ont une vue en lecture seule (plus bas).
**Avant de commencer** : l'architecture est validée (ou le livrable a été ouvert) et contient au moins un composant.
**Résultat** : les choix techniques, les environnements et le document acceptés sont écrits dans la spec ; rien n'est écrit avant votre clic.

## Étapes

1. Ouvrez le projet, puis **Spec**, puis **Technique** : la page **Cahier technique** s'ouvre. S'il est vide, cliquez **Proposer le cahier technique**, ou **Écrire à la main**.
2. Dans la fenêtre de l'agent, choisissez **Compléter le cahier**, **Comparer les options d'un choix** (s'il reste un choix à trancher), **Rendre les exigences mesurables** (s'il existe des exigences) ou **Tout reproposer**, puis cliquez **Lancer**. Les premières propositions arrivent avant la fin ; vous pouvez quitter la page.
3. Relisez les propositions, groupées en **Document**, **Stack**, **Opérations de l'API**, **Exigences** et **Environnements**. Pour chacune : **Accepter**, **Modifier**, **Rejeter**, ou **Demander une modification à l'agent**. **Remettre à relire** annule une décision. Les valeurs précédées de « ≈ » sont des estimations à vérifier.

   ![Relecture groupée des propositions, thème clair](../../../design/screens/captures/S-spec-technical/review-grouped-light.png)

   **Les choix de la stack se décident ici.** Le tableau **Options comparées** met les critères en lignes et les options en colonnes ; la colonne mise en avant suit votre choix. Sous le tableau, **Option retenue** coche d'avance l'option **Recommandé** : changez-la au besoin, ou cochez **À trancher plus tard**, puis cliquez **Accepter**. **Accepter les N restantes** garde l'option cochée de chaque choix, la recommandée par défaut ; un choix sans recommandation reste à trancher. Un choix déjà tranché que l'agent repropose garde votre option. Cochez et acceptez avant de recharger la page : une option cochée sans acceptation n'est pas gardée.

   ![Option retenue d'un choix en relecture, thème clair](../../../design/screens/captures/S-spec-technical/review-choice-open-light.png)

   **Corriger avant d'accepter.** **Modifier** ouvre la proposition dans le même formulaire que pour un élément enregistré, déjà rempli (pour un choix de la stack, avec l'option cochée). Corrigez, puis **Accepter la version modifiée** : rien n'est écrit avant **Enregistrer**. Fermer le panneau abandonne la correction et laisse la proposition à relire. Il en va de même sur les écrans **Fonctionnel** (règles, rôles, parcours), **Données** (tables), **Architecture** (composants, flux, décisions) et **Sécurité** (menaces, données, droits, exigences, résumé). Les relations et les jeux d'exemple des Données, et les liens ajoutés à un composant déjà enregistré, se corrigent après enregistrement.

   ![Corriger une proposition, thème clair](../../../design/screens/captures/S-spec-technical/correct-proposal-light.png)

4. Cliquez **Enregistrer N dans la spec**.

   **Revenir à la relecture** : tant qu'il reste des propositions à relire ou des acceptées non enregistrées, un bouton en haut de l'écran y ramène (**Relire N propositions** ou **Relecture : N à enregistrer**). Il existe aussi sur le Fonctionnel, les Données, l'Architecture et la Sécurité.

   Sur un grand projet, l'agent travaille par étapes (la stack couche par couche, puis les opérations, les exigences, les environnements et le document). Un bandeau **Bilan du lancement** dit combien d'étapes ont été traitées et nomme celles qui ont été écartées, avec le motif (par exemple « Stack · Services et API (réponse coupée) »). Il se lit en relecture et, quand il ne reste rien à relire, sur l'onglet **Stack** vide ou à l'ouverture de la page vide. Pour compléter ce qui manque, relancez **Proposer avec l'agent**.

   ![Étapes écartées et Stack sans choix, thème clair](../../../design/screens/captures/S-spec-technical/no-stack-light.png)

5. Pour des choix enregistrés restés **À trancher**, cliquez **Relire N choix à trancher** en haut de l'écran : ils se relisent comme les propositions de l'agent, sans le relancer. **Accepter** retient l'option cochée (la **Recommandé** d'avance), **Rejeter** laisse le choix à trancher, **Accepter les N recommandés** les prend d'un coup. Terminez par **Enregistrer N dans la spec** avant de changer d'onglet : vos décisions ne sont pas gardées autrement.

   ![Relecture des choix à trancher, thème clair](../../../design/screens/captures/S-spec-technical/choices-review-light.png)

   Un choix se tranche aussi un par un. Onglet **Stack** : ouvrez-le, comparez les **Options comparées**, puis cliquez **Choisir** suivi du nom de l'option. Le choix est enregistré aussitôt (« Choix enregistré ») : vous pouvez enchaîner le suivant sans attendre. L'indicateur de l'en-tête dit où en est la spec : « Enregistré » quelques secondes, puis « Synchronisation avec GitHub… », puis « À jour » quand l'écriture est dans le dépôt. Si une écriture échoue après coup, un bandeau « Non enregistré » apparaît avec **Réessayer** et **Annuler**.

   ![Choix à trancher et sa fiche, thème clair](../../../design/screens/captures/S-spec-technical/list-stack-fiche-light.png)

   **Trancher plusieurs choix en une fois** : dès que deux choix au moins sont **À trancher**, cliquez **Trancher plusieurs choix** sous la barre de compte.

   - Cochez des choix un par un, par couche (**Toute la couche …**) ou tous (**Tout sélectionner**). Rien n'est coché à l'ouverture.
   - L'option **Recommandé** est déjà retenue ; changez-la au besoin. Un choix sans recommandation n'est enregistré que si vous lui donnez une option (« Choisissez une option : sans elle, ce choix ne sera pas enregistré. »).
   - Cliquez **Enregistrer N choix** (ou Ctrl / ⌘ + Entrée) : tout le lot est écrit en une seule version de la spec, 200 choix au plus. La feuille se ferme et l'écran annonce « N choix enregistrés ».
   - Sur un cahier **Validé**, l'enregistrement annule la validation : la feuille le rappelle.
   - Pendant une écriture, ou tant que la liste rattrape la précédente, le bouton est indisponible et dit pourquoi.

   Pour modifier un choix déjà tranché, ouvrez sa fiche puis **Modifier**.

   ![Trancher plusieurs choix, thème clair](../../../design/screens/captures/S-spec-technical/bulk-stack-light.png)

6. Pour compléter à la main : **Nouveau choix** (ou **Modifier** dans une fiche) et **Nouvel environnement** (ou **Modifier** au-dessus du tableau, puis le nom de l'environnement). À la création, **Décrire en une phrase, l'agent remplit le formulaire** puis **Préremplir** vous fait gagner la saisie. Terminez par **Enregistrer dans la spec** ou **Enregistrer les modifications**.

   ![Environnements, variables et intégrations, thème clair](../../../design/screens/captures/S-spec-technical/list-environments-light.png)

   Une intégration externe qui correspond à un choix de la stack le rappelle : **Choisi dans la stack : …** (cliquez le nom pour ouvrir la fiche), ou **À trancher dans la stack** tant que le choix est ouvert. Le rapprochement se fait sur les noms ; quand il n'est pas certain, la ligne reste telle quelle.

7. **Variables et secrets** : la spec ne garde que les noms et leur usage, jamais les valeurs. Les valeurs restent dans le coffre de votre hébergeur.
8. Onglet **API** : cherchez une opération (par exemple « reservation. »), filtrez par zone, puis cliquez une ligne. La fiche donne l'entrée, la sortie, les erreurs, qui peut l'appeler et sa limite de débit. **Fiche · YAML · Contrat généré** change l'affichage : le contrat apparaît quand le choix technique de l'API est tranché et nomme oRPC. La liste charge la suite en approchant du bas.

   ![Opération et sa fiche, thème clair](../../../design/screens/captures/S-spec-technical/api-light.png)
   ![Contrat généré d'une opération, thème clair](../../../design/screens/captures/S-spec-technical/api-contract-light.png)

9. **Nouvelle opération** (ou **Modifier** dans une fiche) : écrivez l'**Entrée**, la **Sortie** et les **Erreurs** une ligne par élément, en séparant par « · » (« nom · type · contrainte », « CODE · quand · règle »). Le composant n'est pas demandé : il est déduit de la zone.
10. Onglet **Exigences** : chaque carte porte une cible mesurable et sa vérification. **Nouvelle exigence**, ou le crayon d'une carte. La couverture arrivera avec la Qualité.

    ![Exigences par catégorie, thème clair](../../../design/screens/captures/S-spec-technical/nfr-light.png)

11. Onglet **Document** : lisez les sections, **Accepter** ou **Rejeter** une rédaction proposée, **Marquer comme validée**, ou **Rédiger avec l'agent** sur une section « Section à rédiger ».

    Pour écrire vous-même : **Modifier** à côté du statut (ou **Écrire moi-même** sur une section à rédiger), saisissez le texte (sélectionnez du texte pour le mettre en gras, en italique ou en lien ; tapez **/** sur une ligne vide pour insérer un titre, une liste ou un tableau), puis **Enregistrer la section**. Le texte non enregistré est gardé sur votre appareil : **Reprendre mon brouillon**. Une rédaction proposée par l'agent se corrige aussi avec **Modifier**, puis **Accepter la version modifiée**. Les documents d'**Architecture** et de **Sécurité** se modifient de la même façon.

    ![Modifier une section, thème clair](../../../design/screens/captures/S-spec-technical/edit-document-light.png)

## Valider le cahier technique

Quand la **Stack** compte au moins un choix et que tous sont tranchés, cliquez **Valider** dans l'en-tête. Sinon le bouton est désactivé et le résumé dit pourquoi : « aucun choix de stack : ajoutez-en un avant de valider », ou « … choix à trancher avant de valider », y compris sur un cahier **À revoir**. L'écran annonce « Cahier technique validé », l'en-tête affiche qui a validé, quand et sur quelle version, et **Sécurité** devient disponible (« Prêt ») dans la barre latérale.

![Cahier validé, thème clair](../../../design/screens/captures/S-spec-technical/validated-light.png)

## Après une validation

Si l'architecture change ensuite, un bandeau « L'architecture a changé depuis la validation » liste les changements. **Voir les changements** ouvre l'architecture ; **Proposer les mises à jour** relance l'agent. Les choix et les exigences concernés sont entourés en ambre. Relisez, puis cliquez de nouveau **Valider**.

## Client et Business

Une fois le cahier **Validé par l'équipe**, les cinq onglets se lisent sans modification ; les opérations se lisent sans YAML ni contrat généré. Le **Client** peut cliquer **Commenter** (le choix ouvert, l'opération ouverte, les exigences ou les environnements), ou **Poser une question à l'équipe** sous une section du document. Avant la validation, l'écran affiche « Le cahier technique est en cours de validation par l'équipe ».

## Vérifier que ça a marché
Les éléments acceptés apparaissent dans leur onglet et le résumé de l'en-tête les compte (« … choix · … opérations · … exigences · … environnements »).

## Si quelque chose ne va pas
| Message | Cause | Que faire |
|---------|-------|-----------|
| Une valeur de secret ne peut pas entrer dans la spec : gardez seulement le nom de la variable. | Un texte contient une clé, un mot de passe ou un jeton | Retirez la valeur. Le contrôle ne reconnaît pas tout : relisez vous-même avant d'enregistrer |
| Le technique s'ouvre quand l'architecture est validée : validez-la, ou ouvrez le livrable. | L'architecture n'est pas validée | Validez l'architecture, ou demandez à un propriétaire ou un administrateur d'ouvrir le livrable |
| L'architecture est vide : enregistrez au moins un composant avant de proposer le cahier technique. | Aucun composant enregistré | Complétez l'architecture |
| La spec a changé depuis l'affichage de cette page | La spec a reçu une autre écriture depuis que vous l'avez ouverte | Rien n'a été écrit. Cliquez **Recharger**, puis recommencez votre action ; dans **Trancher plusieurs choix**, vos cases et vos options sont gardées |
| N choix cochés ne sont plus à trancher : ils ne seront pas enregistrés. | Ces choix ont été tranchés ou retirés entre-temps | Enregistrez les autres ; modifiez les premiers depuis leur fiche si besoin |
| Impossible de charger les choix à trancher | Problème de lecture | Cliquez **Réessayer** |
| Revalidez l'architecture pour relancer l'agent. | L'architecture a changé et n'est pas revalidée | Revalidez-la |
| Un choix technique reste à trancher : tranchez-le avant de valider le cahier. | Un choix est resté ouvert | Onglet **Stack** : tranchez-le, puis **Valider** |
| Aucun choix de stack : ajoutez un choix technique avant de valider le cahier. | Le cahier n'a aucun choix de stack | Onglet **Stack** : **Nouveau choix**, ou relancez l'agent et enregistrez ses choix |
| Étapes écartées : … (réponse coupée) ou (réponse invalide) | Une partie de la réponse de l'agent n'a pas pu être utilisée | Relancez **Proposer avec l'agent** ; si la même étape reste écartée, signalez-le à votre équipe technique |
| Aucun contrat : le choix ST-api reste à trancher. / Aucun générateur pour la stack retenue | Le choix de l'API est ouvert, ou n'est pas oRPC | Tranchez le choix ; seul TypeScript · oRPC a un générateur |
| La limite ne se retire pas d'ici : saisissez-en une. | Une limite de débit existante a été vidée | Remplacez-la, ou modifiez le fichier dans le dépôt de spec |
| Un choix de ce rôle existe déjà. / Un environnement de ce nom existe déjà. | Le nom est pris | Modifiez l'élément existant |
| Impossible de charger le cahier technique | Problème de lecture | Cliquez **Réessayer** |
