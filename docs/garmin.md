# The Garmin watch

## Connect it
1. Open https://connect.garmin.com/app/settings/personalApiToken and sign in to your Garmin account.
2. "Create Key", accept the terms, choose the longest duration (1 year), copy the key. Garmin shows it only
   once.
3. On the coach's page: **Me** ("Moi"), the settings at the top right, "Connect Garmin Connect" ("Connecter Garmin Connect"), paste the key.

**Never give the key in the discussion.** Garmin sends an email about a week before it expires: make a new one
and paste it in the same place. You can delete it on Garmin's side at any time.

This is Garmin's official access to your own data: free, read-only, for personal use.

## What arrives by itself
| | What it becomes |
|---|---|
| **Activities, all sports** | A line in the history, with its duration, distance, climb, heart rate, energy, sets and repetitions. The recent ones also go to the coach, with everything the watch measured, even for an unknown type of activity: it links them to the plan and adds what you say |
| **Every day** | Measures: sleep and score, heart rate variability, resting heart rate, Body Battery, steps or wheelchair pushes, energy spent, stress, weight, VO2 max, and what a connected scale sends: body fat, muscle, water, bone, visceral fat |

At the first connection, every activity ever recorded comes in, then the daily numbers, latest first, for as long as
Garmin has some. It takes a few openings of the page: the settings say how far back it is.

An activity on a day with a planned session, or with one you already told, does not count until the coach has
matched them. Nothing counts twice.

The watch often takes one exercise for another. The coach and the page suggest what it most likely was, from the session planned, the order, the
muscle and the load, and nothing changes until you say yes.

If it is wrong most of the time, turn off "Trust the exercises my watch recognises" ("Faire confiance aux exercices reconnus par ma montre") in the settings.
Only the time, the heart rate and the totals of sets and repetitions then count. The details come from what you say, "done as planned, except the bench press at 65" being enough.
Nothing is erased: turned on again, everything comes back.

Reading happens when the page or the discussion is opened, at most every ten minutes. The watch must have
synced with the phone before. If Garmin does not answer, the rest works normally.

The resting heart rate is only reliable if the watch is worn at night. Otherwise the page says so next to the figure.

## What the coach can fetch in addition
The details of an activity, the sets of a strength session one by one when its original file holds them, a night, the heart rate of the day, oxygen, hydration, zones, meals noted in
Garmin, the menstrual cycle if the person talks about it.

## What Garmin does not give
Training Readiness, Training Status and recovery time are not in this access.

## Staying in control
- What the person says wins over the watch.
- A day or a measure that was erased does not come back.
- "Disconnect" ("Déconnecter") stops the reading and erases the key. What is already saved stays.
- The key is encrypted with `COACH_TOKEN` and is not in the export. If `COACH_TOKEN` changes, it must be pasted
  again.
