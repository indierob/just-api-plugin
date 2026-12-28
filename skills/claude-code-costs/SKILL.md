---
name: claude-code-costs
description: Shows what Claude Code cost on this machine, split into the main conversation and each kind of subagent, and what the subagents would cost on Haiku 5.5. Use when someone asks why their Claude Code usage or bill is so high, why they hit their session limit or weekly limit, what their subagents cost, or how to spend less in Claude Code.
license: MIT for this skill. The command is free without a limit. See LICENSE.txt in the folder of the program
compatibility: Needs Node 20 or later. Reads the transcripts that Claude Code keeps in ~/.claude/projects.
---

# What did Claude Code cost here?

The program adds up the requests in the transcripts on this machine at Anthropic's list prices. It calls no model, sends nothing, and prints no text from the transcripts.

```
node "${CLAUDE_SKILL_DIR}/../cheaper-model/program/just-api.mjs" spend
```

Add `--limit` if the question is about a session limit, a 5-hour limit or a weekly limit. Then the program takes the last limit that was reached and shows what filled its window. If none was reached, it shows the five hours that cost most.

`--days 7` looks at the last week. `--json` gives the same as data. `--folder <path>` reads another configuration folder.

## Say what came out

Start with the largest amount. It is usually the main conversation, so say that before you talk about subagents.

- **Long history.** Every request sends the whole conversation again. `/clear` between two jobs and `/compact` make it shorter.
- **History written again.** After a break the cache has expired and the next request pays the full price. A new conversation is cheaper than an old, long one after a break.
- **Results of tools.** Long output of commands and searches stays in the history. A subagent that runs the tests or searches gives back a short answer instead.
- **Subagents on larger models.** The last column shows the same tokens on Haiku 5.5. That is no forecast, because another model writes another number of tokens. `model: haiku` in the file of a subagent moves it. Offer to change one file, and do it only if the user agrees.

On a subscription the dollars are not a bill. They show what weighs on the limits. `/usage` in Claude Code shows how full those are.

Whether a cheaper model can write the code of this project is another question. The skill `own-commits` answers it with the project's own tests.
