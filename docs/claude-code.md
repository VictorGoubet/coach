# The coach runs in Claude Code

    Phone
      ├─ Claude app, Claude Code session ── dictation, photos, discussion
      │      ├─ hooks: load and check, every time
      │      └─ tools: Claude reads and notes by itself
      │                 │
      │                 ▼
      │            Platform ── journal, documents, measures, photos
      │                 │
      └─ Tracking page ◄┘

Decided by the owner: everything happens in Claude Code, with all its features. Claude calls the tools by itself,
and the session guarantees that nothing is forgotten.

## The principle against forgetting (proposed)
Claude decides **what** to note and how to interpret it. The code guarantees that **nothing is lost**.

| Moment | Hook | What happens for certain |
|---|---|---|
| The session starts, resumes or has just been compacted | `SessionStart` | Date, coach context, today's and tomorrow's program are loaded |
| The person sends a message | `UserPromptSubmit` | His exact words are saved, marked "to process". The date and time are given to Claude again |
| Claude wants to finish its answer | `Stop` | If a message is still "to process", it must first note it or mark it "nothing to keep" |
| The conversation is about to be summarized | `PreCompact` | Instruction on what the summary must keep |

- The original words are saved by the code before Claude answers. Even if it forgets or if the session cuts
  off, the information exists.
- A scheduled task picks up whatever is still "to process".
- Platform unreachable: the hook tells Claude, who warns the person. It never pretends to have noted
  something.
- Messages from scheduled tasks also go through `UserPromptSubmit`: tell them apart from what the person said.
- Sessions are disposable: opening a new one loses nothing.

## Tools
`context`, `save`, `search`, `show`, `list`, `stats`, `garmin`, `add_photo`, `see_photo`, `forget`.
None of them is about sport.

## Where Claude Code runs
| | Cloud session (proposed) | Remote Control on your own server |
|---|---|---|
| Machine to keep on | No, apart from the platform | Yes, with the Claude Code process running |
| Hooks of the repository | Yes, if the session has only one repository | The docs do not say; expected, because the session is local |
| Photo from the phone saved as a file | Yes, tested | Yes, in `~/.claude/uploads/` |
| Data | On the platform, over the internet | Can stay on the same machine |

In the cloud, the files of the session can disappear: everything goes to the platform.
The access key goes in the "network secrets" of the environment, never in the repository.

## Account
Personal Claude account and GitHub repository: see [ai-access.md](ai-access.md).

Sources (2026-12-24):
- https://code.claude.com/docs/en/hooks
- https://code.claude.com/docs/en/cloud-environments
- https://code.claude.com/docs/en/claude-code-on-the-web
- https://code.claude.com/docs/en/mobile
- https://code.claude.com/docs/en/remote-control
