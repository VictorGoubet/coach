# Connexion à l'IA

Vérifié le 2026-12-24 dans la documentation officielle. À revérifier avant de construire.

## Options
| | A. Clé API personnelle | B. Abonnement Claude personnel via l'Agent SDK | C. Conversation dans l'app Claude, plateforme en connecteur |
|---|---|---|---|
| Où on parle au coach | Dans notre app | Dans notre app | Dans l'app Claude |
| Coût en plus de l'abonnement | À l'usage, 10 à 25 $ / mois (estimation ci-dessous) | Aucun, consomme les limites du plan | Aucun |
| Ouvrir à d'autres personnes | Oui | Non | Chacun avec son compte |
| Changer de modèle | Oui | Claude seulement | Outils compatibles MCP |
| Point faible | Coût variable | Réservé à soi, dépend d'une règle qui peut changer | Expérience coupée en deux ; la page est à part |

**Choix du propriétaire : le coach tourne dans Claude Code**, variante de C avec les hooks en plus.
Détail dans [claude-code.md](claude-code.md).
A reste ouverte ensuite : les mêmes outils serviraient à notre propre app avec une clé API.

Estimation de A : 30 messages par jour, 15 000 tokens de contexte presque tous en cache,
700 tokens de réponse. Cela donne environ 20 $ / mois avec un grand modèle et 10 $ avec un modèle intermédiaire.
Les photos et la réflexion du modèle s'ajoutent. À mesurer en vrai.

## Règles d'Anthropic
- L'Agent SDK connecté à un plan Claude consomme les limites de l'abonnement. Un changement
  annoncé en juin 2026 est en pause.
- Les développeurs de produits doivent utiliser une clé API. Il est interdit de faire passer les
  requêtes d'autres utilisateurs par un abonnement ou de proposer la connexion claude.ai dans
  son app sans accord préalable.

Sources :
- https://code.claude.com/docs/en/legal-and-compliance
- https://code.claude.com/docs/en/agent-sdk/overview
- https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan

## Abonnement fourni par l'employeur
Déconseillé ici, même si c'est techniquement faisable :
- le compte et ses données sont gérés par l'entreprise. Son Primary Owner peut exporter les
  conversations. Non vérifié : si les appels de l'Agent SDK font partie de cet export ;
- le contenu est très intime : photos du corps, santé, alimentation ;
- l'historique du coach dépendrait d'un compte perdu en cas de départ ;
- l'usage personnel demande l'accord de l'entreprise.

Source : https://support.claude.com/en/articles/13346720-export-your-organization-s-data

## Voix
La dictée au micro, décidée par le propriétaire : le texte arrive comme un message normal, rien à construire.
