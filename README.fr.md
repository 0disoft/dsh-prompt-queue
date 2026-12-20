# DSH Prompt Queue 0.13

[English](README.en.md) · [한국어](README.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Envoyez des consignes en série dans une même session web de DeepSeek Harness 0.3.0-rc.4. Chaque message attend la fin du tour précédent. Utilisez une session normale au repos. Le mode TUI et les sous-agents ne sont pas pris en charge.

## v0.24 · Prompt Queue

Les contrôles DSH vérifient les paramètres, la substitution des entrées, la reprise, l’annulation et la lecture des anciennes listes pour chaque installation. Seule la version 0.3.0-rc.4 reste prise en charge. L’interface de bureau se vérifie séparément.

La conservation des résumés est désactivée par défaut. Choisissez A et B pour comparer localement les étapes terminées, ignorées manuellement ou automatiquement, inachevées et la durée (B − A). À nombre égal, comparez les étapes par position. Les tâches peuvent différer et la durée peut inclure les attentes et vérifications. Actualiser ou désactiver la conservation efface la sélection.

Si deux fenêtres modifient des lignes différentes, vérifiez la liste combinée et les numéros de ligne avant de sauvegarder. Vous pouvez aussi choisir une seule version. Les modifications communes, de l’ordre, des validations, des variables, des sources liées ou des combinaisons nécessitent un choix manuel. Tout nouvel enregistrement relance la comparaison.

Après une interruption, ouvrez **PQ** dans la même session. Vérifiez les indices disponibles, les compteurs prévus, les répétitions ignorées, les validations et le prochain message. En cas de doute, vérifiez le résultat avant de marquer la demande comme terminée ou ignorée. Aucun choix ne la renvoie. Reprenez ou validez ensuite pour continuer.

Activez **Saisie au lancement** sur une ligne et ajoutez `{{input.place}}`. Entrée demande chaque valeur une seule fois par combinaison. Vérifiez avant de lancer. Les valeurs littérales restent hors des listes, exports et résumés. Le texte final est envoyé au modèle et conservé en clair pour la reprise. Évitez les secrets. Seuls les exports avec des déclarations utilisent JSON v2. Les structures les excluent.

**Partager la structure seule** exporte la sélection. **Partager toutes les structures** inclut toutes les listes et combinaisons. Ordre, répétitions, activation, liens et points de validation restent visibles. Noms, textes, identifiants d’origine, substitution de variables et arrêt anticipé sont exclus. L’import attribue des noms numérotés. Renseignez chaque source une fois et chaque ligne indépendante, même inactive. Vérifiez, ajoutez et enregistrez.

L’exécution rapide réutilise les résultats lors de la navigation avec les flèches. Pour les longues listes, l’éditeur réutilise la taille en octets des textes inchangés et recalcule le plan si une source liée ou une validation change.

Ouvrez **Impact** pour comparer le texte enregistré et le texte modifié selon l’ordre du brouillon. Vérifiez les listes et combinaisons actives, les tours modifiés et les validations. Une nouvelle source affiche tous ses usages actifs. Depuis une ligne, détachez une copie et confirmez le rétablissement du texte partagé enregistré. Le titre modifié reste en place et les combinaisons utilisent toujours la liste.

Utilisez ↶ Annuler la modification et ↷ Rétablir avant l’enregistrement. La saisie dans un champ ou un import groupé compte pour une modification. Ctrl+Z reste natif. L’historique reste en mémoire pendant l’édition (20 modifications et 8 Mio sérialisés au maximum). Il est effacé après un enregistrement réussi et ne modifie pas la file en cours.

Sélectionnez une étape ou utilisez Tab pour voir le titre complet et jusqu’à deux lignes de texte. L’exécution rapide indique la première étape active, le nombre maximal de tours et la présence de validations.

Dans **Settings → Prompt Queue**, choisissez une liste et modifiez une étape et ses répétitions. Ouvrez **Points de contrôle** ou **Réglages de liste** pour les autres options. Enregistrez avant de quitter. Dans la conversation, ouvrez **PQ**, recherchez, sélectionnez avec ↑/↓ et appuyez sur Entrée pour lancer. Utilisez **Aperçu** pour vérifier ou **Gérer les listes** pour modifier.

## Lancer une exécution

1. Cliquez sur **PQ** près du champ de saisie. À l’ouverture, **Automatique · DSH** suit la langue de DSH puis celle du navigateur si nécessaire. L’anglais sert de repli. Le choix manuel est mémorisé localement.
2. Choisissez une liste ou **＋ Nouvelle liste**. Rédigez une invitation à une balade ou au club de lecture en six tours. Essayez six retouches ou 15 variantes. Un exemple combiné comprend 21 tours.
3. Vérifiez chaque message dans **Aperçu**. Les exemples demandent du texte dans la conversation. Vos consignes restent dans le profil local jusqu’à leur envoi ou exportation.
4. Lancez la file dans la session cible. Fermer le panneau ne l’arrête pas. **Arrêter les envois restants** empêche le prochain envoi. **Annuler le tour en cours** demande aussi à DSH d’interrompre ce tour.

## Listes et reprise

- Une source partagée modifie toutes les lignes liées. Détachez une copie pour la modifier séparément. Activez les variables `{{step}}` et `{{repeat_index}}` pour insérer les numéros de ligne initiale et de répétition, à partir de 1.
- Un point de contrôle attend votre validation. Pour 3 à 5 répétitions, l’arrêt anticipé ignore les suivantes après deux réponses consécutives sans anomalie signalée. Vérifiez les conclusions du modèle.
- **Enregistrer** écrit les listes en clair dans le profil DSH. Évitez les secrets. Changer de langue préserve les textes enregistrés. Ouvrez **Importer et exporter en JSON → Ajouter les listes par défaut**, vérifiez les copies, ajoutez-les et enregistrez. Les exports v1 classiques incluent les sources et les chemins.
- Limites de 100 tours, 2 MiB pour les listes et 8 MiB par exécution. Après actualisation, ouvrez PQ et vérifiez la dernière demande avant la reprise. Les demandes incertaines ne sont pas renvoyées. Les résumés facultatifs conservent jusqu’à 20 exécutions sans consignes ni réponses.

## Installation

Utilisez Node.js 22.13+ et npm. Redémarrez le profil web après installation. La commande `dsh plugin --profile web remove @0disoft/dsh-prompt-queue` désinstalle le module et conserve les listes.

```sh
npm ci
npm test
npm pack
dsh plugin --profile web add ./0disoft-dsh-prompt-queue-0.24.0.tgz
```
