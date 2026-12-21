Un worktree est une seconde copie de travail du même dépôt, en checkout sur une **autre branche**,
dans son **propre dossier** — tout en partageant l'historique du dépôt. Il vous permet (à vous ou
à un agent) de travailler sur une branche de fonctionnalité sans toucher à votre checkout
principal.

Dans TwiCC, un worktree apparaît comme **son propre** [projet](help/projects), automatiquement
relié au dépôt principal. Ses sessions, son coût et son activité **remontent dans la vue du projet
parent**, pour que vous voyiez tout ensemble au lieu de tout cloisonner.

### Où les worktrees sont créés

Le paramètre **répertoire des worktrees** détermine où TwiCC crée les nouveaux worktrees, et
préremplit le chemin lorsque vous en créez un. Le paramètre global est un **modèle** avec des
variables résolues par projet — `{git_root}` (sa racine git), `{project_name}` (son nom, ou le nom
du dossier s'il n'en a pas) et `{project_basedir}` (le nom de son dossier). Ainsi,
`{git_root}/.worktrees` garde les worktrees dans chaque dépôt, tandis que
`/home/me/worktrees/{project_name}` les rassemble tous au même endroit. Chaque projet peut le
remplacer par son propre chemin absolu. Définissez le modèle global dans
**Paramètres → Projets**. Définissez le chemin d'un projet dans sa boîte de dialogue de modification.

### En créer un

Vous créez un worktree en démarrant une nouvelle session dedans. Dans un menu **Nouvelle
session**, chaque ligne de projet comporte à sa droite un bouton de worktree — une branche avec
un **+** ; cliquez dessus pour ouvrir la boîte de dialogue du worktree. (Le bouton n'apparaît que
pour les projets qui sont des dépôts git.)

Dans la boîte de dialogue :

- **Nouveau worktree** — TwiCC crée le worktree et sa branche à l'emplacement choisi.
- **Worktree existant** — adoptez un worktree déjà présent sur le disque que TwiCC ne connaît
  pas encore (l'onglet « Worktree existant »).

Dans les deux cas, vous pouvez démarrer tout de suite un brouillon de session dans le nouveau
worktree.

### Nettoyer

**Archiver** masque un worktree dans le sélecteur de projet et les menus
Nouvelle session. Ses fichiers restent sur le disque.

Ouvrez **Worktrees** juste sous **Artefacts** dans la barre latérale de gauche.
Choisissez un dépôt et sélectionnez **Actualiser** pour afficher la liste à jour.
L’URL conserve le dépôt choisi. La liste comprend les copies créées hors de
TwiCC et les projets archivés. Recherchez par branche ou chemin, filtrez par
état ou triez par branche, état ou dernière activité de discussion visible.

Les **Détails de la vérification** affichent les marqueurs d’opération Git,
les problèmes d’inspection et un échantillon des chemins modifiés. Les
chemins probablement générés et les données de développement locales sont
signalés séparément. Les vérifications habituelles de suppression s’appliquent.

**Discuter avec un agent** ouvre un brouillon modifiable et non envoyé pour
un examen en lecture seule dans cette copie. TwiCC peut enregistrer une copie
externe et demande confirmation avant de désarchiver un projet. La copie
doit toujours exister et correspondre à la liste.

Lorsque la copie est admissible, **Supprimer le worktree** affiche son chemin
et sa branche avant la confirmation. Fermez d’abord les éditeurs et outils
externes qui utilisent ce dossier. TwiCC revérifie la copie, puis supprime le
dossier. La branche, les commits et l’historique des discussions restent
disponibles.
