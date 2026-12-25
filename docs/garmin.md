# The Garmin watch

## Connect it
1. Open https://connect.garmin.com/app/settings/personalApiToken and sign in to your Garmin account.
2. "Create Key", accept the terms, choose the longest duration (1 year), copy the key. Garmin shows it only
   once.
3. On the coach's page: **Me** ("Moi"), "Connect a Garmin watch" ("Connecter une montre Garmin"), paste the key.

**Never give the key in the discussion.** Garmin sends an email about a week before it expires: make a new one
and paste it in the same place. You can delete it on Garmin's side at any time.

This is Garmin's official access to your own data: free, read-only, for personal use.

## What arrives by itself
| | What it becomes |
|---|---|
| **Activities, all sports** | A message that the coach files: the matching planned session, or an extra session. Everything the watch measured is passed on with its unit, even for an unknown type of activity |
| **Every day** | Measures: sleep and score, heart rate variability, resting heart rate, Body Battery, steps or wheelchair pushes, energy spent, stress, weight, body fat, VO2 max |

At the first connection, one year of daily numbers is brought in little by little. Older activities stay at
Garmin: the coach can look them up when it needs them.

Reading happens when the page or the discussion is opened, at most every ten minutes. The watch must have
synced with the phone before. If Garmin does not answer, the rest works normally.

The resting heart rate is only reliable if the watch is worn at night. Otherwise the page says so next to the figure.

## What the coach can fetch in addition
The details of an activity, a night, the heart rate of the day, oxygen, hydration, zones, meals noted in
Garmin, the menstrual cycle if the person talks about it.

## What Garmin does not give
Training Readiness, Training Status and recovery time are not in this access.

## Staying in control
- What the person says wins over the watch.
- A day or a measure that was erased does not come back.
- "Disconnect" ("Déconnecter") stops the reading and erases the key. What is already saved stays.
- The key is encrypted with `COACH_TOKEN` and is not in the export. If `COACH_TOKEN` changes, it must be pasted
  again.
