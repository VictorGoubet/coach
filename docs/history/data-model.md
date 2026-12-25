# Data model (proposal)

Central idea: **the code knows shapes, never sport.** No "exercise", "run" or "meal" table.

## Building blocks
| Block | Role | Example |
|---|---|---|
| **Journal** | What happened. We add, we correct with a new entry, we do not erase unless asked. | "Run, 10 km, 52 min, heavy legs" |
| **Living documents** | What is true today, rewritten by the agent, with versions. | Portrait, constraints, goals |
| **Program** | What was agreed, in optional parts, with the reason of each change. | Fixed week, weeks A and B, phases of a preparation |
| **Traits** | Facts nobody planned a box for, under free names. | Left-handed, climbs since 2015, works nights |
| **Events** | What life brings, with what it does to the sessions, and how the person feels or expects to. | Holiday in February, flu last week, no energy on Friday |
| **Measures** | Register of the quantities tracked, created by the agent as it goes. | Weight (kg), waist (cm), pace (min/km) |
| **Views** | What the agent chooses to show, described as data. | "Weight curve over 12 weeks" |

A journal entry always keeps **the original words** next to the interpretation:

    {
      "date": "2026-12-24",
      "type": "session",                     // free, chosen by the agent
      "said": "10 k in 52, heavy legs",
      "measures": [
        { "measure": "distance", "value": 10, "unit": "km" },
        { "measure": "duration", "value": 52, "unit": "min" }
      ],
      "estimated": false,
      "linked_to": "session planned on Thursday"
    }

## What stays in the code
Neutral functions: save, search, add up, average, plot, remind.
**The calculations are done by the code**, because an LLM makes mistakes on long additions.
Choosing what to calculate, and what it means, is up to the LLM.

## Beautiful visuals without hard-coding anything
A small set of fixed, polished components: curve, bars, calendar, key figure, checklist, photo comparison,
text. The agent chooses which ones, with which data.

## Risks identified
- **Duplicate names** ("bench", "bench press"): the agent checks the register before adding a measure to it,
  and can merge two of them.
- **Growing context**: at each exchange, the agent receives the living documents and the last days. It fetches
  the rest with tools.
