# Spécification v1

Statut : **validée par Victor le 2026-12-24.** Mise à jour le même jour pour la 1.1 : montre Garmin,
hébergement gratuit, base Postgres, dictée au lieu des appels. Les autres notes donnent le contexte.

## 1. But
Un coach sport et nutrition dans le téléphone, qui connaît la personne sur des années. Claude Code
est le coach. La plateforme est sa mémoire et la page de suivi. Elle n'appelle aucun LLM.

Réussi si : on parle, le coach sait où on en est, il adapte sans juger, et rien n'est perdu.
Raté si : il faut remplir des formulaires, il oublie, il culpabilise, ou un nouveau sport demande
de changer le code.

## 2. Périmètre
**Dans la v1** : setup par la conversation, programme et son remaniement sous contraintes, séance
en cours, alimentation activable, point de la semaine, photos, mémoire long terme, page de suivi,
montre Garmin, sauvegarde et export.

**Hors v1** : autres montres et Strava, superposition de photos, cocher une série sur la page, lecture sans
réseau, plusieurs personnes sur une même installation (chacun a la sienne), clé API et autres modèles. Chaque donnée est tout de même rattachée à
une personne.

## 3. Approches
| Approche | Retenue ? | Raison |
|---|---|---|
| Notre app avec clé API | Non | Discussion, voix et photos à construire, IA payée à l'usage |
| App Claude (chat) et connecteur | Non | Rien ne garantit que Claude lise et note à chaque fois |
| **Claude Code, hooks et plateforme** | **Oui, choix de Victor** | Voix et photos déjà là, et les hooks garantissent la mémoire |

## 4. Les morceaux
Un seul dépôt, choix de Victor. Une session de développement ne doit rien noter dans le journal : elle s'ouvre dans
un environnement sans `COACH_URL`, où les hooks et les outils se taisent.

**La plateforme.** Un serveur (Node, TypeScript, Hono) et la page de suivi (React, Vite,
installable sur l'écran d'accueil). Tout est dans une base Postgres, photos comprises. Sans
`DATABASE_URL`, la base est intégrée au serveur et tient dans un dossier : le même code tourne sur Vercel
et sur un ordinateur à la maison.

**La session**, ouverte pour parler au coach.
- `CLAUDE.md` : la manière d'être du coach.
- `.claude/settings.json` : les hooks.
- `bin/coach` : un seul fichier, utilisé par les hooks **et** par Claude.

Claude passe par des outils : `bin/coach mcp` est un petit serveur MCP lancé dans la session. La commande
seule ne suffisait pas : en conditions réelles, Claude Code refuse un long JSON dans une ligne de
commande, et rien n'était noté. Elle reste en secours, avec un fichier JSON.

## 5. Données
Tout porte `person_id`. Aucun nom de table ou de champ ne parle de sport.

| Table | Contenu |
|---|---|
| `person` | Nom, fuseau horaire (Europe/Paris au départ, confirmé au setup) |
| `message` | Mots exacts, date, session, origine (`person`, `scheduled` ou `watch`), état (`pending`, `handled`, `nothing`) |
| `entry` | Journal : type libre, titre, début et fin, texte, `data` JSON, estimé ou non, messages d'origine, élément prévu lié, entrée remplacée |
| `measure` | Registre : nom, sujet facultatif (« charge » / « squat »), unité, description, synonymes |
| `measure_value` | Entrée **ou élément prévu**, mesure, valeur, fourchette facultative, numéro de groupe (la série), date |
| `day_coverage` | Pour un jour et un domaine libre (« alimentation ») : complet ou partiel. Rien veut dire inconnu |
| `planned` | Titre, type libre, début et fin de période, contenu, état dit (`confirmed`, `not_done`, `cancelled` ou rien), sens du silence (`done` ou `unknown`) |
| `document` | Type libre (portrait, contraintes, objectif, programme, stratégie, savoirs, résumé…), texte, actif ou non, période, date de bilan ; toutes les versions sont gardées |
| `photo` | Image, date, légende, entrée liée |
| `view` | Composant de la page, position, description JSON validée |
| `garmin` | Clé chiffrée et état de la connexion. Jamais dans l'export |
| `garmin_seen` | Ce qui est déjà arrivé de la montre, ou que la personne a effacé et qui ne doit pas revenir |

Corriger crée une nouvelle entrée qui remplace l'ancienne. Supprimer se fait seulement à la demande de
la personne et efface vraiment : messages d'origine, entrées, anciennes versions et photos. Les résumés
concernés sont à réécrire. Chez l'hébergeur, l'historique de la base expire en quelques heures ; les copies
chiffrées, en 30 jours. L'historique des discussions dans
Claude se supprime dans Claude : le coach le rappelle.

## 6. Le temps et le silence
Règles complètes dans [temps.md](temps.md).
- L'état d'un élément prévu se calcule à la lecture : si rien n'est dit et que la période est finie,
  c'est `silence` qui décide. Une séance vaut `done`, l'alimentation `unknown`.
- Les réponses distinguent toujours « supposée » et « confirmée ».
- Une séance supposée compte avec son volume **prévu** (10 km, 1 h). Les totaux donnent les deux parts.
- Après plus de 7 jours sans aucun message, la règle ne change pas, mais le coach pose une seule
  question au retour et corrige d'un coup si besoin.
- Alimentation : seuls les jours **complets** entrent dans les moyennes. Le coach juge si un jour est
  complet ; un petit-déjeuner seul ne l'est pas.
- Le coach planifie quelques semaines d'avance. Le contexte signale quand il reste moins de 7 jours.

## 7. La session
| Hook | Action |
|---|---|
| `SessionStart` (startup, resume, clear, compact) | Affiche `coach context` : date et heure, documents actifs, aujourd'hui, demain, semaine, 7 derniers jours, derniers résumés, messages en attente |
| `UserPromptSubmit` | Enregistre le message, puis affiche date, heure et séance du jour |
| `Stop` | S'il reste un message en attente dans cette session, bloque **une fois** et demande de le traiter. Avec `stop_hook_active`, laisse finir |
| `PreCompact` | Consigne : garder l'état de la séance en cours et les décisions non notées |

- Un message de moins de 10 minutes reste à sa discussion : deux discussions ouvertes ne le notent pas
  deux fois.
- Un message resté en attente apparaît au prochain `coach context` et est repris par la tâche planifiée.
- Plateforme injoignable : le hook ne bloque pas la conversation. Il dit à Claude que rien n'est
  enregistré, et Claude le dit à la personne.
- Un envoi répété parce que la réponse s'est perdue ne compte qu'une fois. Un message déjà noté ne peut pas
  donner une deuxième entrée.
- Une séance dite non faite le reste tant que la personne ne dit pas le contraire, et son volume ne peut
  pas être compté.
- Claude Code coupe la sortie d'un hook à 10 000 caractères. `coach context` tient donc sous 9 000 :
  temps, contraintes, objectif, stratégie en cours, aujourd'hui, demain, messages en attente. Il finit
  par la liste de ce qui reste à lire (`coach context --more`). Un test vérifie la limite avec un
  profil de plusieurs années.

Outils : `context`, `save`, `search`, `show`, `list`, `stats`, `garmin`, `add_photo`, `see_photo`, `forget`.
`save` enregistre tout en une fois (journal, prévu, documents, vues, messages traités) : tout passe ou
rien ne passe. Entrées et sorties en JSON validé, erreurs lisibles par Claude.
`stats` fait les calculs : somme, moyenne, minimum, maximum, tendance, par jour, semaine ou mois,
avec le nombre de jours renseignés.

### La montre
Détail dans [garmin.md](garmin.md). Les activités arrivent comme des messages à ranger, donc le contrôle
`Stop` vaut aussi pour elles. Les chiffres du quotidien deviennent des mesures sans passer par le coach.

## 8. Le coach (`CLAUDE.md`)
- Setup : écouter d'abord, redemander seulement ce qui manque, faire relire le portrait.
- Parler la langue du sport de la personne, et suivre ce qui compte dans celui-là.
- Respecter les contraintes écrites. Pour Victor : 3 × 10 km et 2 × 1 h de muscu, volume fixe ;
  contenu modifiable pour les 2 muscu et 1 course.
- Suggérer, expliquer, accepter le refus. Jamais de reproche.
- En séance : réponses courtes, une proposition à la fois.
- Alimentation : fourchettes, jamais de fausse précision. Active seulement si la personne le veut.
- Photos : décrire des tendances visibles, pas un taux de masse grasse au pour cent près.
- Toute stratégie garde son pourquoi, sa date de bilan et son résultat.
- Santé : en cas de douleur, malaise, perte de poids rapide ou rapport difficile à la nourriture,
  ralentir et orienter vers un professionnel.

## 9. La page de suivi
En français, pensée pour le téléphone, claire et sombre.

    ┌─────────────────────────────┐
    │ Jeudi 24 décembre           │
    │ AUJOURD'HUI                 │
    │ Muscu B, 1 h                │
    │ Squat · Presse · Tirage     │
    │ DEMAIN   Course 10 km       │
    │ L M M J V S D               │
    │ ● ◌ ● ○ ○ ·  ·              │
    │ ● confirmée ◌ supposée ○ prévue │
    │ Poids, 12 semaines   ╲__╱╲_ │
    ├─────────────────────────────┤
    │ Suivi · Historique · Photos · Moi │
    └─────────────────────────────┘

- **Suivi** : aujourd'hui, demain, semaine, montre du matin si elle est connectée, puis les vues choisies par le coach.
- **Historique** : le journal, avec recherche et filtre par période.
- **Photos** : ajout depuis le téléphone, galerie par date. Sert aussi de secours si les photos de la
  discussion ne sont pas récupérables.
- **Moi** : objectif, contraintes, stratégies et « ce que le coach sait de moi », avec correction et
  suppression. Aussi la connexion de la montre et l'export.

Composants de vue : courbe, barres, chiffre clé, calendrier, liste, texte.

## 10. Sécurité
- HTTPS partout. Rien n'est lisible sans connexion, photos comprises.
- La clé Garmin se colle sur la page, jamais dans la discussion, et le coach n'y a pas accès.
- Page : mot de passe long, cookie `HttpOnly`, essais limités.
- `bin/coach` : jeton séparé et révocable, gardé dans les « network secrets » de l'environnement
  Claude, jamais dans un dépôt.
- Sauvegarde quotidienne chiffrée hors du serveur. Export complet : JSON et photos.
- Compte Claude et dépôt personnels.

## 11. Ordre de construction
1. Plateforme : données, règles du temps, API et commande `coach`.
2. Session : hooks et `CLAUDE.md`. Testé ici avec de vraies sessions et un faux profil.
3. Page de suivi.
4. Mise en ligne, sauvegardes, tâche planifiée du point de la semaine. Essai sur le téléphone.

Les étapes 1 à 3 n'ont besoin d'aucun compte. L'étape 4 demande un hébergement, un compte Claude
personnel et un dépôt GitHub privé.

**Où tourne la session** : session cloud. Remote Control reste possible avec la même commande.

**Point de la semaine** : la tâche planifiée du dimanche soir traite les messages en attente et prépare
le résumé. Le coach en parle à la discussion suivante. Pas de notification dans la v1.

## 12. Vérifié depuis
| Question | Réponse |
|---|---|
| Une photo envoyée en session cloud est-elle un fichier ? | Oui, le coach la range à l'identique |
| La voix ? | Dictée au micro : le texte arrive comme un message normal, donc il est noté |

## 13. Laissé au constructeur
Bibliothèques secondaires, forme exacte du JSON, style visuel (à montrer avant de figer), format des
résumés, hébergeur.
