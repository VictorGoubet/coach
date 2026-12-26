# Security and privacy

Your coach knows a lot about you. It is one installation per person, on your own accounts, and only as safe as those accounts.

## Once is enough
- **Two-factor sign-in** on Vercel, Neon, Claude, and GitHub if you use it. Whoever enters one of them can read everything.
- **Personal accounts**, never your employer's: a company can export the conversations of its accounts, and you lose them when you leave.
- **A password made by a password manager**, not one you use elsewhere.
- **Vercel**: in the project, "Settings", "Deployment Protection", keep "Vercel Authentication" on. It closes the other addresses of the project.
- **Claude**: in the privacy settings, choose whether your conversations may train the models. They are kept 5 years if so, 30 days otherwise
  ([source](https://code.claude.com/docs/en/data-usage), checked on 25 December 2026). Other tools have their own setting.
- **Alone on the repository**, if you deploy from GitHub: what is pushed to `main` goes online with access to your data.
- **[Backups](backup.md)** on: the only way back from something erased by mistake.

## The two keys
| | Opens | Where it is |
|---|---|---|
| Your password | The page | In your head or your password manager. The server only keeps a hash |
| The coach's key, `COACH_TOKEN` | Everything, for the agent | On Vercel, and in `.coach/connection.json` in your folder, never in git |

## A lost phone, a forgotten password
Run `bin/coach open` in your folder: the page asks for a new password, and every browser is signed out.

If the **key** may have leaked, change `COACH_TOKEN` on Vercel, redeploy, then `bin/coach connect <address>`. Your watch has to be connected again: its key is encrypted with this one.

## Notifications
Off until you turn them on. The text goes through the service of your browser, encrypted: it cannot read it. It shows on your locked screen, like any other: your phone can hide its content.

## What stays on your device
So that the page opens at once, your browser keeps what the tabs last showed, until the next day, and your photos for 30 days. Sign out, in the settings, and all of it goes: do it on a device that is not yours.

## What is erased
It leaves the page right away, Neon's history within 6 hours, and the nightly copies within 30 days. The conversation itself is deleted in the tool where it took place.
