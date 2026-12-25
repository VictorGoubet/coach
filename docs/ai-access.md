# Access to the AI

Checked on 2026-12-24 in the official documentation. To check again before building.

## Options
| | A. Personal API key | B. Personal Claude subscription through the Agent SDK | C. Conversation in the Claude app, platform as a connector |
|---|---|---|---|
| Where you talk to the coach | In our app | In our app | In the Claude app |
| Cost on top of the subscription | Pay per use, $10 to $25 / month (estimate below) | None, uses the plan's limits | None |
| Open to other people | Yes | No | Each with their own account |
| Change model | Yes | Claude only | Tools that support MCP |
| Weak point | Variable cost | For yourself only, depends on a rule that can change | Experience split in two; the page is separate |

**the owner's choice: the coach runs in Claude Code**, a variant of C with hooks added.
Details in [claude-code.md](claude-code.md).
A stays open for later: the same tools would serve our own app with an API key.

Estimate for A: 30 messages a day, 15,000 tokens of context almost all in cache, 700 tokens per answer.
This gives about $20 / month with a large model and $10 with a mid-range model.
Photos and the model's thinking come on top. To be measured in real use.

## Anthropic's rules
- The Agent SDK connected to a Claude plan uses the subscription's limits. A change announced in June 2026
  is on hold.
- Developers of products must use an API key. It is forbidden to send other users' requests through a
  subscription, or to offer the claude.ai login in your app, without prior approval.

Sources:
- https://code.claude.com/docs/en/legal-and-compliance
- https://code.claude.com/docs/en/agent-sdk/overview
- https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan

## What Anthropic keeps
On a personal plan, Claude Code included, a privacy setting decides whether conversations may train the models: kept
5 years if so, 30 days otherwise. Checked on 2026-12-25: https://code.claude.com/docs/en/data-usage

## Subscription provided by an employer
Not recommended here, even if it is technically possible:
- the account and its data are managed by the company. Its Primary Owner can export the conversations.
  Not checked: whether Agent SDK calls are part of this export;
- the content is very private: photos of the body, health, nutrition;
- the coach's history would depend on an account that is lost when you leave;
- personal use needs the company's agreement.

Source: https://support.claude.com/en/articles/13346720-export-your-organization-s-data

## Voice
Dictation with the microphone, decided by the owner: the text arrives like a normal message, nothing to build.
