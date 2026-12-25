# La montre Garmin

## La connecter
1. Ouvrir https://connect.garmin.com/app/settings/personalApiToken et se connecter à son compte Garmin.
2. « Create Key », accepter les conditions, choisir la durée la plus longue (1 an), copier la clé. Garmin ne la
   montre qu'une fois.
3. Sur la page du coach : **Moi**, « Connecter une montre Garmin », coller la clé.

La clé ne se donne **jamais dans la discussion**. Garmin envoie un e-mail environ une semaine avant qu'elle
expire : en refaire une et la coller au même endroit. On peut la supprimer chez Garmin à tout moment.

C'est l'accès officiel de Garmin à ses propres données : gratuit, en lecture seule, pour un usage personnel.

## Ce qui arrive tout seul
| | Ce que ça devient |
|---|---|
| **Activités, tous sports** | Un message que le coach range : séance prévue correspondante, ou séance en plus. Tout ce que la montre a mesuré est transmis avec son unité, même pour un type d'activité inconnu |
| **Chaque jour** | Des mesures : sommeil et score, variabilité cardiaque, cœur au repos, Body Battery, pas ou poussées de fauteuil, dépense, stress, poids, masse grasse, VO2 max |

À la première connexion, un an de chiffres quotidiens est repris petit à petit. Les activités plus anciennes
restent chez Garmin : le coach peut les consulter quand il en a besoin.

La lecture se fait à l'ouverture de la page ou de la discussion, au plus toutes les dix minutes. La montre doit
s'être synchronisée avec le téléphone avant. Si Garmin ne répond pas, le reste marche normalement.

## Ce que le coach peut aller chercher en plus
Le détail d'une activité, une nuit, la fréquence cardiaque du jour, l'oxygène, l'hydratation, les zones, les
repas notés chez Garmin, le cycle si la personne en parle.

## Ce que Garmin ne donne pas
Training Readiness, Training Status et le temps de récupération ne sont pas dans cet accès.

## Garder la main
- Ce que la personne dit l'emporte sur la montre.
- Une journée ou une mesure effacée ne revient pas.
- Déconnecter arrête la lecture et efface la clé. Ce qui est déjà enregistré reste.
- La clé est chiffrée avec `COACH_TOKEN` et n'est pas dans l'export. Si `COACH_TOKEN` change, il faut la recoller.
