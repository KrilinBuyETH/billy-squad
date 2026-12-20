# Fonctionnalités de Billy Squad

Retour à l'[accueil du projet](../README.md).

## Comptes multiples

- **Plusieurs comptes** : ajoute autant de comptes Claude et Codex que tu veux (par exemple un perso et un pro). Donne-leur un nom, puis connecte chacun une fois.
- **Un compte par projet, ou par agent** : la barre du haut choisit le compte du projet. Chaque fenêtre d'agent peut avoir son propre compte.
- **Changer de compte** : changer le compte d'un agent le relance. Il reprend sa conversation. Le premier message après le changement est plus lent et plus coûteux, parce que le cache n'est pas partagé. Évite de le faire en pleine tâche. Si Claude propose « Resume from summary », choisis-le : moins de jetons.
- **Quotas par compte** : les barres 5 heures et semaine sont affichées pour chaque compte, avec l'heure de remise à zéro.
- **Compte principal intact** : le compte déjà présent sur ton ordinateur (`~/.claude`, `~/.codex`) n'est jamais touché. Chaque compte ajouté a son propre dossier de configuration.
- **Aucun identifiant lu** : la connexion se fait dans le programme officiel (`claude`, `codex`). L'app lui demande seulement si le compte est connecté. Elle ne lit ni ne copie jamais tes identifiants.

## Équipe d'agents

- **Rôles** : un chef, un développeur, un testeur et tes propres rôles. Chaque agent a sa fenêtre, son terminal et ses consignes.
- **Assistant, modèle, effort** : pour chaque rôle, tu choisis Claude Code ou Codex, ainsi que le modèle et l'effort.
- **Messagerie** : `send_message`, `inbox` et `list_agents`. Un message apparaît dans la fenêtre du destinataire. Claude Code et Codex ont les mêmes outils.
- **Équipes par projet** : chaque projet a sa propre équipe, isolée des autres. L'équipe est mémorisée et se rouvre d'un clic, avec la même conversation.
- **Pause et arrêt** : mettre un agent en pause, le reprendre, ou arrêter tout un projet. La case reste en place.
- **Vidage automatique** : quand le contexte est trop plein ou que le cache est perdu, l'application vide la conversation entre deux tâches. Le chef n'est jamais vidé.
- **Éditeur de rôles** : créer, modifier ou supprimer tes rôles : consignes, couleur, modèle et connecteurs.

## Suivi et outils

- **Suivi de consommation** : jetons par agent, taille du contexte, et barres de quota 5 heures et semaine pour Claude et Codex. Ce sont les dernières mesures locales.
- **Connecteurs** : des sources prêtes à l'emploi (Blender, shadcn/ui, Magic UI, Lucide…), à activer par projet.
- **Services par API** : brancher un service avec une adresse et une clé. La clé n'est jamais affichée aux agents. Chaque appel hors lecture demande ta confirmation.
- **Skills** : des dépôts de skills conseillés. Rien n'est activé tout seul.
- **Bibliothèque d'assets** : chercher et copier images, sons, modèles et polices dans le projet, avec la licence notée.
- **Graphe du cerveau** : une vue de tes notes Markdown et de leurs liens `[[...]]`. Lecture seule, avec aperçu et recherche.

## Application

- **Vérification des outils** : au premier lancement, l'app vérifie Node.js, Claude Code et Codex. Elle propose d'installer ce qui manque, seulement après ton clic et ta confirmation. Sans droits administrateur.
- **Mises à jour** : l'app vérifie les nouvelles versions sur GitHub. Tu installes toi-même.
- **Français et anglais**. Tes données restent sur ta machine.
