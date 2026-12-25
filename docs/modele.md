# Modèle de données (proposition)

Idée centrale : **le code connaît des formes, jamais du sport.** Aucune table « exercice »,
« course » ou « repas ».

## Quatre briques
| Brique | Rôle | Exemple |
|---|---|---|
| **Journal** | Ce qui s'est passé. On ajoute, on corrige par une nouvelle entrée, on n'efface pas sans demande. | « Course, 10 km, 52 min, jambes lourdes » |
| **Documents vivants** | Ce qui est vrai aujourd'hui, réécrit par l'agent, avec versions. | Portrait, contraintes, objectifs, programme |
| **Mesures** | Registre des grandeurs suivies, créé par l'agent au fil de l'eau. | Poids (kg), tour de taille (cm), allure (min/km) |
| **Vues** | Ce que l'agent choisit d'afficher, décrit en données. | « Courbe du poids sur 12 semaines » |

Une entrée du journal garde toujours **les mots d'origine** à côté de l'interprétation :

    {
      "date": "2026-12-24",
      "type": "séance",                      // libre, choisi par l'agent
      "dit": "10 bornes en 52, jambes lourdes",
      "mesures": [
        { "mesure": "distance", "valeur": 10, "unite": "km" },
        { "mesure": "duree",    "valeur": 52, "unite": "min" }
      ],
      "estime": false,
      "lie_a": "séance prévue du jeudi"
    }

## Ce qui reste dans le code
Des fonctions neutres : enregistrer, chercher, additionner, moyenner, tracer, rappeler.
**Les calculs sont faits par le code**, car un LLM se trompe sur de longues additions.
Le choix de quoi calculer, et ce que ça veut dire, revient au LLM.

## Beaux visuels sans rien coder en dur
Un petit jeu de composants fixes et soignés : courbe, barres, calendrier, chiffre clé, liste à
cocher, comparaison de photos, texte. L'agent choisit lesquels, avec quelles données.

## Risques identifiés
- **Doublons de noms** (« bench », « développé couché ») : l'agent consulte le registre avant
  d'y ajouter une mesure, et peut en fusionner deux.
- **Contexte qui grossit** : à chaque échange, l'agent reçoit les documents vivants et les
  derniers jours. Il va chercher le reste avec des outils.
