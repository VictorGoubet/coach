# Parcours

## 1. Setup
Une conversation, pas un questionnaire. La personne raconte sa vie, ses habitudes et son sport,
donne ses mesures si elle en a, et ajoute des photos (short, t-shirt ou sous-vêtements).
L'agent analyse, puis **redemande ce qui manque**.

Résultat : un portrait de départ que la personne relit et corrige.

## 2. Remaniement du programme
L'agent part de ce qui est fait aujourd'hui (nombre de séances, contenu) et propose une nouvelle
version dans les contraintes données. Il explique chaque changement. La personne accepte, refuse
ou négocie.

## 3. Pendant la séance
La séance prévue est à l'écran, et on peut parler à tout moment :

> « La machine est prise, j'ai pas envie d'attendre, je fais quoi ? »

    ┌─────────────────────────────┐
    │ Muscu B               24:10 │
    │ ✓ Squat          4 × 8 @ 70 │
    │ ▸ Presse         3 × 12     │
    │   Tirage         3 × 10     │
    │─────────────────────────────│
    │ Presse prise ? Fentes avec  │
    │ haltères, 3 × 10 par jambe, │
    │ 2 × 16 kg.                  │
    │   [ Je prends ]  [ Autre ]  │
    │─────────────────────────────│
    │            ( 🎙 )           │
    └─────────────────────────────┘

À prévoir (proposé) : réponses courtes et rapides, et la séance reste lisible sans réseau.

## 4. Alimentation (module activable)
On dit ce qu'on a mangé. L'agent estime calories et macros **à peu près**, avec une fourchette.
Un repas ou un jour non noté reste « inconnu » : il ne compte pas comme zéro.

## 5. Point de la semaine
Le coach résume ce qu'il a supposé fait, on corrige. Ressenti, mesures, nouvelles photos si on veut. L'agent adapte la suite.

## 6. Reprise après une coupure
Vacances, maladie, trois semaines sans rien noter : on reprend la discussion là où on en est,
sans rattrapage à remplir.
