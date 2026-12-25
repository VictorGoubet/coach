# Mise en ligne

Deux façons, avec le même code et les mêmes données. **Chacun a sa propre installation** : ne pas partager la
sienne, le mot de passe donne accès à tout.

| | A. Vercel et Neon | B. Une machine à soi |
|---|---|---|
| Prix | 0 €, sans carte bancaire | 0 €, plus l'électricité |
| Il faut | Un compte GitHub | Une machine toujours allumée, avec Docker |
| Pour qui | Presque tout le monde | Qui veut garder ses données chez soi |

Prendre des comptes **personnels**, pas ceux de l'employeur (voir [connexion-ia.md](connexion-ia.md)).

## 1. Deux réglages à préparer
`COACH_TOKEN` est la clé du coach :

```bash
openssl rand -hex 32
```

`COACH_PASSWORD` est le mot de passe de la page : 12 caractères ou plus. Garder les deux dans un gestionnaire
de mots de passe.

## 2. Le dépôt, privé
Il doit être sur son compte GitHub personnel, en **privé**. Depuis une copie sur son ordinateur :

```bash
git init -b main && git add -A && git commit -m "Coach"
```

```bash
gh repo create coach --private --source . --push
```

## 3A. Vercel et Neon
1. Sur https://vercel.com, se connecter avec GitHub, plan **Hobby**.
2. « Add New », « Project », importer le dépôt `coach`. Ajouter `COACH_TOKEN` et `COACH_PASSWORD` dans
   « Environment Variables », puis « Deploy ». La page ne marche pas encore : il manque la base.
3. Dans le projet, « Storage », créer une base **Neon**, plan gratuit, région **Frankfurt**, et la relier au
   projet. Vercel ajoute `DATABASE_URL` tout seul.
4. « Deployments », puis « Redeploy ».

Ouvrir `https://<projet>.vercel.app` : la page demande le mot de passe. Les tables se créent toutes seules.

La base gratuite fait 1 Go, soit des années de texte et environ 1 000 photos ajoutées depuis la page, qui les
réduit. Une photo de la discussion est gardée telle quelle, 4 Mo au plus. Offres vérifiées le 24 décembre 2026 :
https://vercel.com/docs/plans/hobby et https://neon.com/pricing.

## 3B. Une machine à soi
Dans `coach`, mettre les deux réglages dans un fichier `.env`, qui n'ira pas dans git :

    COACH_TOKEN=…
    COACH_PASSWORD=…

```bash
docker build -t coach .
```

```bash
docker run -d --name coach --restart unless-stopped -p 127.0.0.1:8080:8080 -v coach-data:/data --env-file .env coach
```

Le coach tourne dans le cloud : il lui faut une adresse **publique en HTTPS**. Le plus simple est Tailscale
Funnel, gratuit et sans nom de domaine :

```bash
tailscale funnel --bg 8080
```

L'adresse affichée, `https://<machine>.<réseau>.ts.net`, est celle de la page. Un tunnel Cloudflare marche aussi
avec un nom de domaine. Ne pas ouvrir de port sur la box.

Mettre à jour : `git pull`, refaire `docker build`, `docker rm -f coach`, puis la même commande `docker run`. Les
données sont dans le volume `coach-data`.

## 4. La page sur le téléphone
Ouvrir l'adresse, entrer le mot de passe, puis « Ajouter à l'écran d'accueil ». Avec une montre Garmin, la
connecter dans **Moi** : voir [garmin.md](garmin.md).

## 5. La session du coach
Le compte Claude doit avoir accès au dépôt : https://claude.ai/connect-github.

Sur https://claude.ai/code, créer un environnement « Coach » :
- **variable** : `COACH_URL=` suivi de l'adresse de la page, sans `/` à la fin ;
- **network secret** : hôte = l'adresse sans `https://`, en-tête `Authorization`, préfixe `Bearer`, valeur =
  `COACH_TOKEN`. Enregistrer le secret autorise aussi cet hôte sur le réseau.

Ouvrir une session sur **`coach` seul, dans cet environnement**. Pour modifier l'application, ouvrir le même dépôt
dans un autre environnement, sans `COACH_URL` : rien n'ira dans le journal. Avec plusieurs dépôts, ou dans un « projet » Claude, les
réglages du dépôt ne sont pas tous chargés et la mémoire ne marcherait pas.

Vérifier avec un premier message : « Quel jour on est, et qu'est-ce que tu sais de moi ? ». Le coach doit donner
la date et dire qu'il ne te connaît pas encore. S'il dit que la mémoire n'est pas chargée, le problème vient de
`COACH_URL` ou du secret.

Ensuite, on parle normalement, au clavier ou avec le micro du clavier, et on joint des photos.

## 6. Le point du dimanche
Demander au coach, dans sa session :

> Crée une tâche planifiée chaque dimanche à 20 h 40, heure de Paris, qui ouvre une nouvelle session avec ce
> message : « [tâche planifiée] Point de la semaine : traite les messages en attente et prépare le résumé. »

Le début `[tâche planifiée]` est nécessaire : sans lui, ce texte serait gardé comme tes propres mots.

## 7. Les copies de secours
Le dépôt contient un travail GitHub qui fait une copie chiffrée chaque nuit et la garde 30 jours, avec les
photos le dimanche. Pour l'activer, dans le dépôt `coach` sur GitHub : « Settings », « Secrets and variables »,
« Actions », et créer trois secrets :
- `COACH_URL` et `COACH_TOKEN`, comme plus haut ;
- `BACKUP_PASSWORD`, 12 caractères ou plus. **À garder aussi dans le gestionnaire de mots de passe** : sans lui,
  les copies sont illisibles, pour tout le monde.

Lancer une première copie : onglet « Actions », « Sauvegarde », « Run workflow ». La date apparaît ensuite dans
**Moi**, et le coach prévient si les copies s'arrêtent plus de 3 jours. GitHub gratuit garde 500 Mo : avec
beaucoup de photos, télécharger plutôt une copie de temps en temps depuis **Moi**, « Tout télécharger ».

Ce qui est supprimé disparaît tout de suite de la page, en 6 heures de l'historique de Neon, et en 30 jours des
copies.

### Restaurer
Télécharger la copie depuis l'onglet « Actions », puis la déchiffrer :

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in coach.tar.gz.enc -out coach.tar.gz
```

La remettre dans une base **vide**. Avec Neon, l'adresse est dans « Storage » :

```bash
npm ci && DATABASE_URL="postgres://…" npm run restore -- coach.tar.gz
```

Avec Docker, serveur arrêté et volume neuf :

```bash
docker run --rm -v coach-data:/data -v "$PWD/coach.tar.gz:/tmp/coach.tar.gz:ro" coach node scripts/restore.ts /tmp/coach.tar.gz
```

C'est aussi la façon de passer de A à B, ou l'inverse. La montre est à reconnecter.

## Si le téléphone est perdu
Changer `COACH_PASSWORD` et redéployer : tous les navigateurs sont déconnectés. Changer `COACH_TOKEN` remplace la
clé du coach : la mettre à jour dans le « network secret » et les secrets GitHub, et recoller la clé Garmin.
