# Coach (nom provisoire)

La mémoire et la page de suivi d'un coach sportif et nutrition personnel, pour **n'importe quelle activité
sportive**. Le coach, c'est Claude, dans Claude Code : il lit et écrit ici avec `bin/coach`.
Aucun sport n'est codé en dur.

- On parle au coach depuis le téléphone, en écrivant ou en dictant, avec des photos si on veut.
- Tout ce qu'on dit est gardé pendant des années, et la page l'affiche.
- Une montre Garmin se connecte en deux minutes : activités, sommeil et récupération arrivent tout seuls.
- Hébergement gratuit, ou chez soi. Chacun a sa propre installation et ses propres données.

**État : 1.1, construite et testée avec de faux profils. Pas encore mise en ligne.**

## Mettre en ligne
Suivre **[docs/mise-en-ligne.md](docs/mise-en-ligne.md)** : Vercel et Neon (gratuits, sans carte), ou n'importe
quelle machine avec Docker ou Node.

## Parler au coach, ou modifier l'application
Le même dépôt, ouvert dans Claude Code, sert aux deux. C'est la variable `COACH_URL` de l'environnement qui décide :

| `COACH_URL` | La session |
|---|---|
| Réglée | Claude est le coach et chaque message va dans le journal |
| Absente | Claude travaille sur le code et rien n'est noté. Il le dit au début |

## Lancer en local
Node 22.18 ou plus récent, rien d'autre : la base est intégrée.

```bash
npm ci && npm run build && npm test
```

```bash
COACH_TOKEN=$(openssl rand -hex 32) COACH_PASSWORD="douze caractères ou plus" npm start
```

La page est sur http://localhost:8080. Les données vont dans `data/`, jamais dans git.

## Réglages
| Variable | |
|---|---|
| `COACH_TOKEN` | La clé du coach, 32 caractères ou plus. Chiffre aussi la clé Garmin |
| `COACH_PASSWORD` | Le mot de passe de la page, 12 caractères ou plus |
| `DATABASE_URL` | Un Postgres. Sans elle, la base est dans le dossier `COACH_DATA` (`data` par défaut) |
| `PORT` | 8080 par défaut |
| `COACH_CLIENT_IP_HEADER` | Derrière un proxy : l'en-tête **qu'il écrit lui-même** avec l'adresse du visiteur |

## Où est quoi
| | |
|---|---|
| `src/server/store.ts` | Toutes les lectures et écritures, règles du silence comprises |
| `src/server/stats.ts` | Les calculs |
| `src/server/context.ts` | Ce que le coach reçoit au début d'une session et à chaque message |
| `src/server/garmin.ts` | La montre |
| `src/server/api.ts` | Les routes, et qui a le droit |
| `src/web/` | La page |
| `CLAUDE.md` | La manière d'être du coach |
| `.claude/settings.json`, `.mcp.json` | Les hooks et les outils qui chargent la mémoire et vérifient que tout est noté |
| `bin/coach` | Le lien entre une session et la plateforme, sans dépendance. Node 22.21 ou plus récent |
| `test/` | Les tests |

Pour passer les tests sur un vrai Postgres : `COACH_TEST_POSTGRES=postgres://…`, **une base vide, elle est
effacée**, un fichier de test à la fois.

## Notes
| Document | Contenu |
|---|---|
| **[mise-en-ligne.md](docs/mise-en-ligne.md)** | Hébergement, session, sauvegardes |
| [garmin.md](docs/garmin.md) | Connecter la montre, ce qui arrive, ce qui n'arrive pas |
| [spec-v1.md](docs/spec-v1.md) | Ce que fait la plateforme et pourquoi |
| [temps.md](docs/temps.md) | Aujourd'hui, demain, et ce que veut dire le silence |
| [decisions.md](docs/decisions.md) | Décidé, encore ouvert, limites connues |
| [vision.md](docs/vision.md), [parcours.md](docs/parcours.md) | Ce qu'on veut, et les moments d'usage |
| [memoire.md](docs/memoire.md), [modele.md](docs/modele.md), [claude-code.md](docs/claude-code.md), [connexion-ia.md](docs/connexion-ia.md), [plan-v1.md](docs/plan-v1.md) | Notes de conception |
