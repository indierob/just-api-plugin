# Sub-agents on Haiku 5.5 for Claude Code

Seven sub-agents for everyday coding jobs, set to `model: haiku`. We tested each one on four jobs, and code checked the results.

```
claude plugin install haiku-agents --marketplace indierob/just-api-plugin
```

| Sub-agent | What it does | Haiku 5.5 | Sonnet 5.6 | Opus 5.6 |
| --- | --- | --- | --- | --- |
| `code-finder` | finds places and facts in the code | 18 of 20, $0.007 | 11 of 12, $0.073 | 4 of 4, $0.183 |
| `test-runner` | runs the tests, names the functions at fault | 20 of 20, $0.008 | 12 of 12, $0.117 | 4 of 4, $0.273 |
| `debugger` | fixes a reported bug | 20 of 20, $0.009 | 12 of 12, $0.102 | 4 of 4, $0.180 |
| `code-reviewer` | finds mistakes in uncommitted changes | 18 of 20, $0.002 | 12 of 12, $0.052 | 4 of 4, $0.108 |
| `test-writer` | writes missing tests | 20 of 20, $0.010 | 12 of 12, $0.081 | 4 of 4, $0.196 |
| `refactorer` | renames and moves code | 20 of 20, $0.008 | 12 of 12, $0.092 | 4 of 4, $0.176 |
| `log-analyst` | answers questions about a log of 43,000 lines | 20 of 20, $0.004 | 12 of 12, $0.066 | 4 of 4, $0.117 |

Jobs done right, and the mean cost of a job at list prices.

How we tested, where Haiku went wrong, and how to move your own sub-agents: https://just-api.ai/claude-code-subagents-haiku-5-5

## Use them

Claude Code picks a sub-agent by its description. You can also name one:

> Use haiku-agents:code-finder to list every place that reads the session cookie.

> Have haiku-agents:test-runner run the tests and tell me what broke.

To change one, copy its file from `agents` to `.claude/agents` in your project. The files are under the MIT license.

The files tell the sub-agent to find your test command itself. If your project leaves out slow tests on purpose, write the exact command into the file or into `CLAUDE.md`. In our test, some runs started the slow tests of a project and took more than ten minutes.

If the variable `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` is set to 1, Claude Code uses the model in `CLAUDE_CODE_SUBAGENT_MODEL` and ignores the one in these files.

On Amazon Bedrock, Google Cloud, Microsoft Foundry and Claude Platform on AWS, `haiku` still means Haiku 4.5 (Claude Code documentation, read on 25 December 2026). Set `ANTHROPIC_DEFAULT_HAIKU_MODEL` to the name your provider gives Haiku 5.5.

## Your own sub-agents and your own code

These jobs were small and clearly described, in two Python libraries. To see what Haiku 5.5 can do in your repository, let it make your past commits again, with your own tests as the judge: https://just-api.ai/own-commits

Questions: hello@just-api.ai
