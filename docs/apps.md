# Talk to your coach

The same coach and the same memory everywhere. Change tool or phone whenever you like.

| Where | How | What you get |
|---|---|---|
| **Claude Code**, in the folder | Nothing to do | Everything: each message is recorded by itself, photos are stored |
| **Cursor, Codex**, in the folder | Nothing to do, accept the `coach` tools when asked | The coach records your messages itself |
| **Claude app**, phone included | A connector, below | The same. Photos you want to keep are added from the page |
| **Claude Code in the cloud** | An environment, below | Everything, from the phone |
| Any tool that speaks MCP | The address and the key, below | Depends on the tool |

Tested with Claude Code. The settings for Cursor and Codex follow their documentation and have not been tried yet.

## An app, with the address and the key
On your page: **Me**, settings, "Talk to your coach". The steps are there, with what to copy: the address, the key after typing your password again, and a sentence.

**Claude**: on claude.ai, "Customize", "Connectors", "Add custom connector". Paste the address, choose the API key sign-in, paste the key. Then create a project, with the sentence as its instructions, and talk to your coach in that project.
Added on the web, it also works on the phone.

**Anything else**: a remote MCP server, over HTTP, with the header `Authorization: Bearer <key>`.

The key opens everything. Only paste it into the settings of a tool you trust, never into a conversation.

## Claude Code in the cloud
This one needs the repository on your own GitHub account, **private**, and [connected to Claude](https://claude.ai/connect-github).

On https://claude.ai/code, create a "Coach" environment:
- **variable**: `COACH_URL=` followed by the address of the page, without `/` at the end;
- **network secret**: host = the address without `https://`, header `Authorization`, prefix `Bearer`, value = the coach's key.

Open a session on this repository alone, in this environment. If the coach says that its memory is not loaded, one of these two is wrong.

**It asks to allow the `coach` tools in each new session.** The repository allows them, but Claude [leaves those rules out in the cloud](https://code.claude.com/docs/en/claude-code-on-the-web.md), so that no repository gives itself rights. "Always allow" lasts for the session, one tool at a time. To be asked less:
- keep the same session for several days, a new one is only needed after an update;
- try the "Auto" permission mode, from the "+" of the session: not tried yet with these tools;
- or use the connector above, where Claude can remember the answer.

Keep `forget` on "ask": it really erases.

## Every morning
Once a day, the coach looks at your day again: what was planned, what you did, how you slept, what you told it. It keeps the session or changes it for today, with the reason and a way back on your page. It never changes your
program without you. Where your tool has scheduled tasks, ask it:

> Look at my day every morning at 6:30: create the scheduled task.

| Tool | With the computer off | To know |
|---|---|---|
| **Claude, in the cloud** (`/schedule`, or claude.ai/code/routines) | Yes | It must reach the coach one of two ways. With the connector above: no repository to choose. Without it: choose this repository and the environment of "Claude Code in the cloud" |
| **Claude desktop app**, in the folder | No, it catches up when the computer wakes up | "Run now" once, and always allow the `coach` tools |
| **ChatGPT desktop app** (Codex), in the folder | No | From the app, not from the terminal |

In the cloud with the repository, it works. The others follow their documentation and have not been tried yet. Without a schedule, your first message of the day does it. Opening the page alone cannot: it brings in what the watch has, but there is no AI in it.

## The Sunday review
Where your tool has scheduled tasks, ask the coach:

> Create a scheduled task every Sunday at 8:40 pm that opens a new session with this message: "[scheduled task] Weekly review: process the pending messages and prepare the summary."

The `[scheduled task]` prefix is required: without it, this text would be kept as your own words.
