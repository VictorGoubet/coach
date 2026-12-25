# Le coach tourne dans Claude Code

    Téléphone
      ├─ App Claude, session Claude Code ── dictée, photos, discussion
      │      ├─ hooks : chargent et vérifient, à chaque fois
      │      └─ outils : Claude lit et note de lui-même
      │                 │
      │                 ▼
      │            Plateforme ── journal, documents, mesures, photos
      │                 │
      └─ Page de suivi ◄┘

Décidé par le propriétaire : tout se passe dans Claude Code, avec toutes ses fonctions. Claude appelle
lui-même les outils, et la session garantit qu'il n'y a pas d'oubli.

## Le principe contre les oublis (proposé)
Claude décide **quoi** noter et comment l'interpréter. Le code garantit que **rien ne se perd**.

| Moment | Hook | Ce qui se passe à coup sûr |
|---|---|---|
| La session démarre, reprend ou vient d'être compactée | `SessionStart` | Date, contexte du coach, programme d'aujourd'hui et de demain sont chargés |
| La personne envoie un message | `UserPromptSubmit` | Ses mots exacts sont enregistrés, marqués « à traiter ». La date et l'heure sont redonnées à Claude |
| Claude veut finir sa réponse | `Stop` | S'il reste un message « à traiter », il doit d'abord le noter ou le marquer « rien à retenir » |
| La conversation va être résumée | `PreCompact` | Consigne sur ce que le résumé doit garder |

- Les mots d'origine sont enregistrés par le code avant que Claude réponde. Même s'il oublie ou si
  la session coupe, l'information existe.
- Une tâche planifiée reprend ce qui serait resté « à traiter ».
- Plateforme injoignable : le hook le dit à Claude, qui prévient. Il ne fait jamais semblant
  d'avoir noté.
- Les messages des tâches planifiées passent aussi par `UserPromptSubmit` : les distinguer de ce
  que la personne a dit.
- Les sessions sont jetables : en ouvrir une nouvelle ne fait rien perdre.

## Outils
`context`, `save`, `search`, `show`, `list`, `stats`, `garmin`, `add_photo`, `see_photo`, `forget`.
Aucun ne parle de sport.

## Où tourne Claude Code
| | Session cloud (proposé) | Remote Control sur un serveur à soi |
|---|---|---|
| Machine à garder allumée | Non, hors plateforme | Oui, avec le processus Claude Code actif |
| Hooks du dépôt | Oui, si la session n'a qu'un seul dépôt | La doc ne le dit pas ; attendu, car la session est locale |
| Photo du téléphone enregistrée en fichier | Oui, testé | Oui, dans `~/.claude/uploads/` |
| Données | Sur la plateforme, via internet | Peuvent rester sur la même machine |

Dans le cloud, les fichiers de la session peuvent disparaître : tout va sur la plateforme.
La clé d'accès se met dans les « network secrets » de l'environnement, jamais dans le dépôt.

## Compte
Compte Claude et dépôt GitHub personnels : voir [connexion-ia.md](connexion-ia.md).

Sources (2026-12-24) :
- https://code.claude.com/docs/en/hooks
- https://code.claude.com/docs/en/cloud-environments
- https://code.claude.com/docs/en/claude-code-on-the-web
- https://code.claude.com/docs/en/mobile
- https://code.claude.com/docs/en/remote-control
