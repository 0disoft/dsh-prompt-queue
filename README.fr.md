# DSH Prompt Queue

> **1.4.0** · Avant la mise à jour, vérifiez les envois en attente dans 0.x, fermez toutes les fenêtres et les hôtes et sauvegardez le profil. Les tâches à envoyer restent en pause. runs.sqlite conserve le texte en clair. Ne relancez pas l’ancienne file.

[English](README.en.md) · [한국어](README.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Plugin client web pour DeepSeek Harness `>=0.3.0-rc.4`.

Par défaut, **File native** ajoute la liste ou la combinaison entière à DSH, même en cours d’exécution. La limite de 100 tours en attente exclut le tour actif. Si le lot dépasse la limite, aucun message n’est ajouté. Gérez la file dans la conversation. Choisissez **Exécution avancée** pour l’envoi tour par tour, les validations, la répétition conditionnelle et la reprise.

L’exécution avancée continue après la réussite de la requête, une fois la session inactive. Pour reprendre à la réouverture de la même session, activez cette option avant chaque exécution (désactivée par défaut). Continuer fenêtre fermée est une option distincte, désactivée par défaut pour chaque exécution. L’hôte DSH doit rester actif. Décochez pour suspendre après le tour en cours. Le redémarrage de l’hôte annule cette autorisation. Les validations, pauses manuelles, autres saisies et résultats incertains exigent une intervention.

**Validation partagée** est désactivée par défaut. Avant une exécution avancée, autorisez les autres écrans du propriétaire du même profil à la contrôler. À une pause de validation, fermez le premier écran et confirmez le prochain message sur un autre. Toute modification renouvelle la validation. Seule la première confirmation ou demande d’arrêt est appliquée. Le fonctionnement en arrière-plan reste indépendant.

Dans la file d’une exécution avancée, sélectionnez **Planifier dans plusieurs discussions**. Choisissez au moins deux exécutions actives du même profil. Autorisez la validation partagée dans les autres fenêtres. Vérifiez le texte commun et les places restantes. Si une session change ou dépasse la limite, aucune réservation n’est faite. Les envois et validations restent indépendants.

**Envoi groupé** fait tourner la priorité entre les discussions prêtes. Chaque discussion conserve son ordre. Les validations, saisies externes et résultats incertains bloquent toujours l’envoi automatique. Pour revenir au fonctionnement indépendant, définissez `PQ_PROFILE_DISPATCH=0` et redémarrez l’hôte DSH.

Avant l’enregistrement ou l’importation, **Comparer les modifications** indique les tours modifiés et les points de validation par liste et combinaison. Sélectionnez un texte lié pour le consulter. Actualisez les résumés pour vérifier les tours transférés dans le même résultat. Seules les fins confirmées par DSH comptent. Sans historique ou lien de lot, la fin peut rester non vérifiée. Seule l’exécution avancée est chronométrée.

**Vérifier l’envoi** · Si la réponse est perdue, PQ vérifie le lot sans le renvoyer. Relancer le démarrage réveille uniquement DSH. Vérifiez la conversation et la file avant de fermer le lot et le transfert avancé associé. Chaque nouvelle exécution crée un autre lot. Les reçus contiennent les identifiants, une empreinte et le statut sans texte. Après sept jours, la requête suivante supprime les reçus résolus. Les autres restent à vérifier.

> TUI et les sous-agents ne sont pas pris en charge.

## Fonctionnalités

- **Listes et séquences** : Listes de prompts réutilisables, bibliothèque de sources partagées et séquences ordonnées de listes
- **Exécution rapide** : Recherche, épinglage, accès aux exécutions récentes et lancement depuis le panneau **PQ** près de la zone de saisie
- **Valeurs dynamiques et arrêt conditionnel** : `{{step}}`, `{{repeat_index}}`, saisies au lancement (`{{input.<name>}}`) et arrêt anticipé après deux réponses consécutives sans anomalie
- **Points de contrôle et pilotage** : Pauses de validation enregistrées, édition/insertion des messages restants, arrêt des envois suivants et annulation du tour en cours
- **Reprise et fusion des conflits** : Reprise basée sur SQLite, blocage multi-fenêtre via le serveur et proposition de fusion ligne par ligne en cas de conflit d’enregistrement
- **Partage et résumés** : Import/export JSON v1/v2 et JSON structure seule, résumés d’exécution optionnels avec comparaison A/B
- **Interface multilingue** : Français, anglais, coréen, chinois simplifié, hindi et espagnol

## Installation

Prérequis : Node.js `22.13+`, npm, DeepSeek Harness `>=0.3.0-rc.4`

```sh
npm ci
npm test
npm pack
dsh plugin --profile web add ./0disoft-dsh-prompt-queue-1.4.0.tgz
```

Redémarrez le profil web après l’installation. Pour désinstaller (les listes enregistrées sont conservées) :

```sh
dsh plugin --profile web remove @0disoft/dsh-prompt-queue
```

## Démarrage rapide

1. Ouvrez **PQ** près de la zone de saisie dans une session standard.
2. Choisissez une liste par défaut ou cliquez sur **Nouvelle liste** pour saisir le nom, le texte et le nombre de répétitions. **Enregistrer** écrit dans `prompt-queue/presets.json` du profil DSH.
3. Ouvrez **Aperçu** pour vérifier l’ordre et le texte final, puis cliquez sur **Ajouter N tours à DSH**. Les modifications non enregistrées s’appliquent aussi à l’exécution en cours.

   Vérifiez les tours en attente et les places restantes. Le serveur vérifie à nouveau la capacité lors de l’envoi. Choisissez **Exécution avancée** pour les validations ou les répétitions conditionnelles. **Copier le diagnostic** ne copie que la version du plugin, le mode, le numéro d’étape et le code du motif.

4. **Exécution avancée** · Fermer le panneau laisse la file active. Utilisez **Arrêter les envois restants** pour bloquer les envois suivants, ou **Annuler le tour en cours** pour demander aussi l’interruption du tour actif.

### Listes par défaut

| Nom | Tours max. | Contenu |
|---|---:|---|
| Invitation à une balade | 6 | Brouillon → questions et réponses → invitation finale |
| Invitation au club de lecture | 6 | Brouillon du club → questions et réponses → invitation finale |
| Améliorer le texte | 6 | Titre, introduction, informations clés, langage simple, conclusion, résumé en une phrase |
| Explorer des variantes | 15 | 5 variantes de titre et 2 variantes pour chaque autre étape |
| Balade et variantes | 21 | Invitation à une balade → Explorer des variantes |
| Club de lecture et variantes | 21 | Invitation au club de lecture → Explorer des variantes |

## Édition des listes et exécution rapide

- **Supprimer la liste** indique les séquences et contrôles concernés. Les séquences devenues vides sont supprimées. **Supprimer tous les exemples par défaut** conserve vos éléments, les imports, les exemples modifiés et leurs dépendances. Vous pouvez supprimer la dernière liste et annuler avant d’enregistrer.
- **Exécution rapide (`PQ`)** : Filtre par nom de liste/séquence et titre de source partagée. Utilisez `↑`/`↓` pour choisir et `Entrée` pour lancer (ouvre d’abord la saisie si des variables de lancement sont actives). Pendant la composition IME, `Entrée` ne sélectionne pas d’élément. Cliquez sur **Aperçu** pour vérifier avant l’envoi.
- **Épinglées et récentes** : Épinglez les listes enregistrées via **Épingler la liste**. Une fois le premier message accepté par DSH, la liste apparaît dans **Exécutions récentes** (8 max., hors listes épinglées).
- **Gestion (`Settings → Prompt Queue` / `Gérer les listes`)** : Sélectionnez une liste à gauche et modifiez une étape à la fois à droite. Réglez les pauses dans **Points de contrôle** et dupliquez/supprimez dans **Réglages de liste**. Aucun envoi n’est effectué depuis les paramètres.
- **Sources partagées** : Enregistrez une ligne directe avec **Créer une source** pour la réutiliser ailleurs. **Détacher une copie** permet de modifier une ligne indépendamment. **Impact · liens actifs** compare le brouillon au texte enregistré (listes/séquences actives affectées, tours modifiés, points de contrôle). Lors de la suppression d’une source, vous pouvez garder des copies indépendantes ou la remplacer.
- **Prompts et séquences** — Avec **＋ Nouveau prompt**, enregistrez un nom et un texte sans créer de liste. Dans **Nouvelle séquence**, utilisez **＋ Lier un prompt** et **＋ Lier une liste** dans l’ordre souhaité. Vous pouvez répéter des éléments sans imbriquer de séquences. Retirer une étape conserve l’original. Dissociez ou remplacez un prompt lié directement avant de le supprimer.
- **Lignes et aperçu** : Réordonnez avec les flèches et décochez pour ignorer une ligne entière (les lignes désactivées nécessitent toujours un texte et un nombre valides). **Aperçu** permet une retouche ponctuelle sur une répétition ; elle disparaît au lancement ou au retour à l’éditeur.
- **Annuler / Rétablir** : Utilisez ↶/↷ pour les modifications non enregistrées. La saisie continue dans un champ et un import groupé comptent chacun pour une étape ; `Ctrl+Z` reste natif dans les champs texte. L’historique reste en mémoire tant que l’éditeur est ouvert (20 actions, 8 MiB sérialisés) et se vide à l’enregistrement.
- **Langue** : Choisissez **Automatique · DSH** ou une langue prise en charge en haut de PQ. Le mode automatique lit la langue de DSH à l’ouverture du panneau (ou celle du navigateur si indisponible) ; les langues non prises en charge basculent vers l’anglais. Le choix manuel est mémorisé dans le navigateur et verrouillé pendant une exécution ou une reprise. Changer de langue ne traduit pas les listes enregistrées ni les messages en attente de reprise. Pour ajouter les listes par défaut d’une autre langue, changez de langue puis passez par **Gérer les listes → Importer et exporter en JSON → Ajouter les listes par défaut**.

## Variables, saisie au lancement et arrêt conditionnel

### Variables statiques

Activez **Utiliser les variables** sur une ligne pour remplacer ces jetons (indexation à partir de 1 ; aucune autre variable n’est interprétée) :

- `{{step}}` : Numéro de la ligne dans la liste standard (lignes désactivées incluses)
- `{{repeat_index}}` : Numéro de répétition de la ligne

### Saisie au lancement

Activez **Saisie au lancement** sur une ligne et placez des jetons comme `{{input.place}}` dans le texte.

- Le nom commence par une lettre ou `_`, puis lettres, diacritiques combinatoires, chiffres, `_` ou `-` (64 caractères max., sensible à la casse).
- Un même nom n’est demandé qu’une fois pour toute la séquence : saisie → aperçu → exécution.
- Les jetons présents dans les valeurs saisies ne sont pas réévalués.
- Les valeurs ne sont pas conservées dans les listes, exports ou résumés, mais le texte final est envoyé au modèle et stocké en clair dans `runs-v2.sqlite` pour la reprise. N’y saisissez aucun secret.
- Seuls les exports contenant des lignes avec saisie au lancement utilisent JSON v2.

### Arrêt conditionnel

Sur les lignes de 3 à 5 répétitions, activez **Arrêter après deux réponses sans résultat** (également applicable aux séquences ; l’instruction ajoutée apparaît dans l’aperçu).

- Un tour compte comme sans résultat uniquement s’il se termine normalement et que la **dernière ligne** de la réponse finale de l’assistant est exactement `{"pq_result":"none"}`.
- `{"pq_result":"found"}`, un format invalide, une interruption, un autre tour, un appel d’outil, un bloc de code ou des marqueurs contradictoires sont exclus.
- Deux résultats consécutifs sans anomalie ignorent uniquement les répétitions restantes contiguës de cette ligne, en s’arrêtant avant les points de contrôle, insertions ou messages modifiés ponctuellement.
- Les compteurs ne sont pas partagés entre lignes ou étapes de séquence ; marquer manuellement une demande incertaine comme terminée ne compte pas comme sans résultat.

## Points de contrôle et pilotage

- **Points de contrôle enregistrés** : Ajoutez des pauses sur les listes ou séquences pour valider avant de poursuivre lors des prochaines exécutions. Dans une séquence, **Fin de liste** suit la dernière ligne active de la liste liée, et une fin de ligne suit le nombre de répétitions. Si la cible ou l’itération fixe est supprimée/désactivée, redéfinissez ou supprimez le point. Plusieurs contrôles sur le même tour sont validés ensemble ; après le dernier tour, l’exécution se termine automatiquement.
- **Commandes en cours d’exécution** :
  - **Pause / Reprendre** : Laisse le tour en cours se terminer et retient l’envoi suivant.
  - **Valider et continuer** : Envoie le message suivant arrêté à un point de contrôle.
  - **Gérer les messages restants** : Réordonne, modifie, ignore ou active/désactive des contrôles sur les lignes non envoyées, et ajoute un prompt en tête via **Insérer la prochaine consigne**. L’édition met automatiquement la file en pause.
  - **Ajouter à la file** — Ajoutez une liste ou une séquence enregistrée pendant l’exécution. Seuls les tours en attente comptent. Si le lot dépasse la capacité restante ou la limite de 8 Mio, aucun tour n’est ajouté. Vous pouvez déplacer ou retirer un lot. Les contrôles et la reprise restent actifs.
  - **Arrêter les envois restants** : Vide la file restante.
  - **Annuler le tour en cours** : Vérifie que le tour actif appartient à PQ, demande l’annulation à DSH et arrête les envois suivants (ne révoque pas les changements déjà appliqués).
- **Entrée externe** : Si un autre message en attente est détecté dans DSH, la progression automatique s’arrête jusqu’au retour à l’inactivité. Si la propriété de la requête devient incertaine ou qu’une autre entrée se mêle au tour actif, l’exécution s’interrompt.

## Reprise et conflits d’enregistrement

### Reprise d’exécution

1. Après rechargement de l’application ou de la page, ouvrez **PQ** dans le **même profil et la même session**.
2. Si une exécution est enregistrée, vérifiez les preuves de la demande précédente, les compteurs prévus (terminés, ignorés, en attente), les sauts automatiques, les pauses et le prochain message.
3. Si la requête est encore active, attendez la fin puis cliquez sur **Revérifier l’historique**. En cas de doute, vérifiez la conversation et le résultat réel avant de choisir **Marquer la demande précédente comme terminée** ou **Ignorer la demande précédente** (aucune des deux ne renvoie la requête).
4. Cliquez sur **Récupérer l’exécution**, puis **Reprendre** ou **Valider et continuer** pour envoyer la suite. **Supprimer la sauvegarde** efface uniquement l’enregistrement sauvegardé.

Par défaut, un écran contrôle l’exécution avancée. La révision partagée autorise les autres écrans du même profil. Après 15 secondes sans contact, l’écran perd le contrôle. Le tour soumis continue. Une fois tous les écrans fermés, seul le mode en arrière-plan activé au départ permet de poursuivre. Les points de contrôle exigent toujours une approbation.

### Conflits d’enregistrement

Quand plusieurs fenêtres modifient le même profil, la première sauvegarde devient la référence. Les suivantes ouvrent **Résoudre les conflits** :

- Si seules des lignes différentes d’une même liste ont changé, une fusion est proposée dans **Aperçu de la liste combinée**.
- Les conflits sur une même ligne, l’ordre, les points de contrôle, les déclarations de variables, les sources liées ou les séquences demandent un choix entre votre brouillon et la dernière sauvegarde.
- Les références manquantes ou noms dupliqués bloquent l’enregistrement. **Enregistrer une copie intégrale** ajoute votre brouillon complet sous de nouveaux ID (mêmes limites de taille). Si un autre enregistrement survient pendant la revue, la comparaison repart sur la nouvelle base.

## Import, export et résumés

### Import et export JSON

| Format | Identifiant (`format`) | Inclus | Exclu |
|---|---|---|---|
| Prompt Queue JSON v1 / v2 | `dsh-prompt-queue` | Listes sélectionnées et dépendances, ou tout (`v2` si saisie au lancement présente) | Historique d’exécutions, métadonnées du profil, valeurs saisies |
| JSON structure seule v1 | `dsh-prompt-queue-structure` | Ordre, répétitions, activation, liens vers les sources, positions de contrôle | Noms, texte, ID d’origine, déclarations de variables/saisies, arrêt conditionnel |

- L’import affiche un aperçu avant **Ajouter aux listes → Enregistrer**. Les éléments sont ajoutés comme copies indépendantes avec numérotation en cas de collision et ne s’exécutent jamais automatiquement.
- L’import de structure génère des noms numérotés ; chaque source partagée doit être remplie une fois et chaque ligne directe (même désactivée) individuellement.

### Résumés d’exécution

**Conserver les résumés** dans **Résumés** (en haut de PQ) est désactivé par défaut. Une fois activé, jusqu’à 20 exécutions démarrées ensuite sont conservées.

- Inclus : ordre initial des étapes, motif d’arrêt, compteurs (terminées, ignorées manuellement, ignorées automatiquement, inachevées), durée écoulée (attentes et reprises incluses) et codes de résultat conditionnel
- Exclus : prompts, réponses, chemins de fichiers, jetons, noms de liste et ID de session
- Désactiver et confirmer la suppression efface les résumés en cours et enregistrés (les sauvegardes de reprise et presets restent intacts).
- Sélectionner deux entrées `A` et `B` calcule `B − A` localement. Si le nombre d’étapes est identique, une comparaison position par position est affichée. Recharger ou désactiver réinitialise la sélection.

## Stockage et limites

### Fichiers du profil (`prompt-queue/`)

| Fichier | Rôle | Remarques |
|---|---|---|
| `presets.json` | Listes, sources partagées, séquences et points de contrôle | Texte en clair |
| `presets.v1.backup.json` | Sauvegarde automatique avant le premier enregistrement d’un fichier v1 | Texte en clair ; refuse la sauvegarde si une copie existante diffère |
| `presets.lock.sqlite` | Sérialise la détection de conflit et le remplacement du fichier | Non utilisé par les éditeurs externes ou anciens hôtes |
| `runs-v2.sqlite` | Sauvegardes de reprise et tables optionnelles de résumés | Prompts en clair (effacés à la fin, à l’arrêt ou à la suppression) |
| `preferences.sqlite` | ID épinglés et récents | Exclu des sauvegardes JSON |

### Limites

| Élément | Limite |
|---|---|
| Tours en attente | 100 |
| Fichier de profil / import JSON | 2 MiB |
| Sources partagées par fichier | 2 000 |
| Listes + séquences par fichier | 500 |
| Requête de sauvegarde d’exécution (UTF-8 JSON) | 8 MiB |
| Historique annuler / rétablir | 20 actions / 8 MiB sérialisés (mémoire) |
| Résumés conservés | 20 derniers |
| Exécutions récentes affichées | 8 dernières |

L’hôte vérifie les identifiants et les révisions. Si une réponse manque, le reçu est consulté sans répéter la commande.

## Limitations

- Chaque envoi attend l’accusé de réception, le message utilisateur correspondant à l’ID de requête, la fin normale du tour et l’état inactif. La fin d’un tour ne garantit pas la réussite de la tâche du modèle.
- L’arrêt conditionnel dépend de la réponse du modèle et ne garantit pas l’absence de défauts.
- Ni la réexécution automatique ni l’exécution exactement une fois (*exactly-once*) ne sont garanties. Une coupure réseau peut désynchroniser l’acceptation DSH et la sauvegarde locale.
- Aucun nouvel envoi n’a lieu lorsque le client est fermé ; une requête déjà transmise peut se poursuivre dans DSH.
- L’exécution s’arrête si les contrats de session, d’événement, d’annulation ou d’ID de requête manquent, ou si la structure finale d’un tour conditionnel est invérifiable.
- L’envoi nécessite un verrou exclusif et un client compatible.
- `presets.json`, `presets.v1.backup.json`, les exécutions actives dans `runs-v2.sqlite` et les exports JSON v1/v2 stockent les prompts en clair. Évitez tout secret.
- Les emplacements de saisie et contrats d’événements peuvent changer selon la version de DSH. Les vérifications web ne valident pas l’interface de bureau.

## Développement et vérification

Vérifiez les fichiers JS et JSX de src avec `npm run typecheck`. La commande `npm run smoke` exige la version de référence `0.3.0-rc.4`. Testez les autres versions séparément. Une rupture de séquence interrompt l’envoi automatique. Vérifiez le résultat dans la même session avant la reprise.

```sh
npm run typecheck
npm test                   # Build et tests unitaires
npm run benchmark:storage  # Mesure les requêtes et octets sur 15/21/100 tours (plafond de 699 209 octets à 21 tours)
npm run smoke              # Installe dans un profil web temporaire avec modèle simulé (DSH + Chrome requis)
npm run benchmark          # Stockage, p95 d’aperçu, notifications de session et tests file/reprise
```

Variables d’environnement et options de vérification des hôtes :

- `DSH_HOST_DIR` : Dossier d’installation DSH de référence (par défaut le chemin Windows standard)
- `DSH_CANDIDATE_DIR` : Dossier d’une installation candidate distincte (vérifie le même `.tgz` via SHA-256 dans un profil temporaire dédié)
- `npm run smoke -- --require-candidate` : Exige la réussite des deux installations. Les résultats sont écrits dans `dist/host-checks.json` ; valider une candidate ne modifie pas automatiquement la version prise en charge.
