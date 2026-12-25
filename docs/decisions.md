# Décisions

## Décidé par le propriétaire
- Toute la logique de coaching passe par un LLM, avec un modèle interchangeable (Claude pour commencer).
- Schémas génériques, aucun sport codé en dur.
- La plateforme sert de mémoire long terme et de page de suivi ; le coach, c'est Claude.
- Le coach tourne dans Claude Code. Il lit et note de lui-même, la session garantit zéro oubli.
- Il connaît la date, ce qui est prévu aujourd'hui et demain.
- Sans information : séance faite, alimentation inconnue. Voir [temps.md](temps.md).
- Module alimentation activable.
- Usage quotidien depuis le téléphone.
- Design d'abord, implémentation ensuite. Dépôt GitHub personnel.
- Spec v1 validée le 2026-12-24.
- Hébergement 100 % gratuit, facile à déployer par n'importe qui. Le serveur à la maison en secours.
- Connexion à Garmin Connect.
- Vraiment n'importe quelle activité sportive, pas seulement la course.
- Page « à la fois sexy et design en mode Apple », compréhensible, pas fouillis.
- Un seul dépôt pour l'application et le coach. Voir la section 4 de [spec-v1.md](spec-v1.md).
- Les commits sont à son seul nom, sans co-auteur.
- La voix, c'est la dictée au micro, pas la conversation vocale.

## Proposé dans la spec v1, donc validé avec elle
- App web installable sur l'écran d'accueil (PWA), plutôt qu'une app native.
- Quatre briques de données : voir [modele.md](modele.md).
- Les calculs sont faits par le code, l'interprétation par le LLM.
- Agenda souple : le programme est une intention, pas une liste de dettes.
- Photos chiffrées, supprimables, jamais dans git.
- Prudence santé : le coach ralentit et oriente vers un professionnel en cas de douleur, de perte
  de poids trop rapide ou de rapport difficile à la nourriture.
- Commencer avec un seul utilisateur, en rattachant chaque donnée à une personne dès le début.

## Choisi pour la 1.1
- **Vercel et Neon** : gratuits, sans carte bancaire. Netlify marcherait aussi, sans rien apporter de plus.
- **Postgres partout**, intégré au serveur quand il n'y en a pas : une seule version du code à maintenir.
- **Accès officiel de Garmin** pour ses propres données, en lecture seule. Pas de mot de passe Garmin stocké,
  pas de connexion détournée. Voir [garmin.md](garmin.md).
- **Une installation par personne** : ses données, ses comptes, son mot de passe.

## Ouvert
1. Le coach doit-il prendre l'initiative d'écrire ? Pas pour l'instant.
2. Strava, Apple Santé, autres montres ?
3. Nom du projet.

## Limites connues
- Une photo envoyée dans la discussion est rangée telle quelle, avec le lieu de prise de vue s'il est
  dans le fichier. La page Photos, elle, réduit l'image et retire le lieu.
- Dans un « projet » Claude ou une session à plusieurs dépôts, rien n'est noté : les réglages du dépôt n'y
  sont pas chargés. Ouvrir `coach` seul.
- La connexion Garmin a été testée avec un faux serveur bâti sur la documentation de Garmin, et avec le vrai
  serveur pour le refus d'une fausse clé. Pas encore avec un vrai compte.
- Safari sur iPhone et la mise en ligne réelle restent à essayer.
