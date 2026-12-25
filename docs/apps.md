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
On your page: **Me**, settings, "Talk to your coach". You find the address, the key after typing your password again, and a sentence.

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

## The Sunday review
Where your tool has scheduled tasks, ask the coach:

> Create a scheduled task every Sunday at 8:40 pm that opens a new session with this message: "[scheduled task] Weekly review: process the pending messages and prepare the summary."

The `[scheduled task]` prefix is required: without it, this text would be kept as your own words.
