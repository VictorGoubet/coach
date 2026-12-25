# Coach v1 Implementation Plan

**Goal:** la plateforme mémoire, la session Claude Code qui n'oublie rien, et la page de suivi.

**Plan de la v1, terminé, gardé pour mémoire. La 1.1 a remplacé SQLite, restic et l'hébergeur : voir
[decisions.md](decisions.md).**

**Spec:** [spec-v1.md](spec-v1.md), [temps.md](temps.md)

**Architecture:** un serveur Node qui exécute directement le TypeScript, SQLite intégré à Node, une
page React servie par le même serveur. La session appelle l'API par `bin/coach`, sans dépendance.

**Stack:** Node ≥ 22.18, Hono, Zod, `node:sqlite`, `node --test`, React, Vite, restic, Docker.

## Contraintes globales
- Aucun nom de table, champ ou règle ne parle de sport. Interface en français, code en anglais.
- Sans information : `silence` décide (`done` ou `unknown`). « Supposée » n'est jamais stocké.
- Sortie d'un hook < 9 000 caractères. Aucun accès sans authentification, photos comprises.
- **Aucun commit** (demande du propriétaire). Exécution : directement dans cette session.

## Choix fixés par ce plan
- **Une seule commande d'écriture, `save`** : un JSON sur l'entrée standard, une transaction. Elle
  regroupe `note`, `plan`, `doc`, `view` et `handled` de la spec. En séance, un appel suffit.
- **`document.load`** = `always` | `session` | `search` : ce qui est chargé d'office est une donnée,
  pas une liste de types codée en dur.
- **`measure.daily`** (réduction par jour) et **`measure.domain`** (seuls les jours complets de ce
  domaine entrent dans les moyennes).
- Les mesures d'un élément prévu sont le volume compté si on ne dit rien. Les cibles (charges,
  exercices) vont dans `content` et ne sont jamais comptées.
- Plateforme injoignable : le message attend dans un fichier local et part au hook suivant.

## Review Focus
1. Changement d'heure et minuit : la date locale reste juste. → Tâche 1
2. Même message envoyé deux fois après une coupure : une seule ligne. → Tâche 2
3. Séance racontée sans distance : le volume prévu comble le manque, marqué supposé. → Tâche 3
4. Apostrophes, emojis et guillemets dans un message. → Tâches 2 et 5
5. Profil de plusieurs années : le contexte reste sous la limite et garde l'essentiel. → Tâche 4

## Tâches
### 1. Temps — `src/server/time.ts`, `test/time.test.ts`
- [x] `localDay(at: Date, tz): string`, `addDays`, `weekStart` (lundi), `diffDays`, `frenchDay`
- [x] Tests : 23 h 30 UTC = lendemain à Paris ; semaine du changement d'heure ; 29 février

### 2. Stockage — `src/server/{db,schemas,store}.ts`, `test/store.test.ts`
- [x] `openDb(path)`, `new Store(db, now)`, `addMessage`, `save`, `search`, `show`, `forget`
- [x] Tests : état calculé (les 5 lignes du tableau de temps.md) ; correction 3 semaines après ;
      transaction annulée si une partie est invalide ; mesure inconnue refusée avec suggestions ;
      message en double ; suppression qui ne laisse le texte nulle part, fichier SQLite compris

### 3. Calculs — `src/server/stats.ts`, `test/stats.test.ts`
- [x] `stats(store, query)` : `value`, `confirmed`, `supposed`, fourchette, jours utilisés et exclus
- [x] Tests : 2 × 8 km sans rien dire = 16 km supposés ; petit-déjeuner seul exclu ; tendance

### 4. Contexte — `src/server/context.ts`, `test/context.test.ts`
- [x] `essential(store)`, `more(store, limit)`, `turn(store)`
- [x] Tests : 5 ans de données < 9 000 caractères avec contraintes et séance du jour ; silence de
      plus de 7 jours ; programme bientôt vide ; premier démarrage

### 5. API et accès — `src/server/{auth,api,index,admin}.ts`, `test/api.test.ts`
- [x] Jeton, mot de passe, cookie, limite d'essais, photos, export
- [x] Tests : toute route refuse sans accès ; blocage après échecs ; faux type d'image refusé

### 6. Session — alors dans un second dépôt : `bin/coach`, `.claude/settings.json`, `CLAUDE.md`
- [x] Tests de `bin/coach` contre un vrai serveur ; coupure puis reprise ; blocage unique de `Stop`
- [x] Vraies sessions Claude Code avec un faux profil

### 7. Page — `src/web/`
- [x] Suivi, Historique, Photos, Moi, connexion ; vérifiée dans Chromium, clair et sombre

### 8. Exploitation — `Dockerfile`, `src/server/backup.ts`, `docs/mise-en-ligne.md`
- [x] Sauvegarde restic, restauration testée, tâche du dimanche décrite

### 9. Relecture indépendante, corrections, mise à jour des notes
