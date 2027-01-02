# Just API for Claude Code

Tests the AI agent in your project after each change of its prompt, tools or model, and names the change that broke a task. Also finds out which tasks a cheaper Claude model can do, and what the prompt is missing where that model fails.

Install it:

```
claude plugin install just-api --marketplace https://just-api.ai/marketplace.json
```

Or from GitHub:

```
claude plugin install just-api --marketplace indierob/just-api-plugin
```

Both hold the same files.

Then ask in your project:

> Can my agent run on a cheaper Claude model?

Other ways to ask:

> Could our support bot run on Haiku 5.5, and what would it save?

> We use Haiku 4.5. What changes if we move this agent to Haiku 5.5?

> I changed the prompt of our agent. Does it still do everything right?

> Could Haiku have made our last ten commits?

> Would a review by Claude have caught our last bugs, and with which model?

> What did my Claude Code subagents cost this month?

## Models that OpenAI switches off in January 2027

| What | Until | What to change |
| --- | --- | --- |
| gpt-5, gpt-5-mini, gpt-5-nano, o3 | already off since 11 December 2026 | [The error message and the new names](https://just-api.ai/openai-model-has-been-deprecated) |
| tts-1, tts-1-hd, gpt-4o-mini-tts | 6 January 2027 | [Two ways out](https://just-api.ai/openai-tts-shutdown), and [a free bridge](https://github.com/indierob/just-api-plugin/tree/main/speech-bridge) that keeps `/v1/audio/speech` working, also with Docker |
| gpt-4o, gpt-4o-mini, gpt-4.1, gpt-4.1-mini | 14 January 2027 | [What breaks when you change only the name](https://just-api.ai/gpt-4o-gpt-4-1-shutdown) |

All dates of OpenAI, Claude and Gemini in one table, and as [a calendar to subscribe to](https://github.com/indierob/just-api-plugin/tree/main/shutdown-dates). For Home Assistant: [which version you need](https://just-api.ai/home-assistant-openai-not-working).

The dates are from [OpenAI's list](https://developers.openai.com/api/docs/deprecations). The program finds these names in a folder and says what to write instead. A new name alone is often not enough: [the errors that come next, and one function that repairs the request](https://github.com/indierob/just-api-plugin/tree/main/openai-errors), in Python and JavaScript. The command is free, calls no model and sends nothing:

```
npm install -g https://just-api.ai/just-api.tgz
just-api models
```

`just-api models --fix` shows each of these OpenAI calls the way it has to look, with the new name and its settings, and `--write` writes them into your files: Python, JavaScript, TypeScript and notebooks. Looking is free, and so are five written files per run. [What it changes and what it leaves](https://just-api.ai/gpt-4o-gpt-4-1-shutdown#fix)

`just-api models --openai --days 60` looks at the end dates in OpenAI's own list, with your key, and ends with exit code 1 when one of your models goes within 60 days. [A workflow that does this every Monday](https://just-api.ai/openai-model-has-been-deprecated#next)

Save the answers of the old model while OpenAI still has it, and compare the new one with them later: [paste a prompt and real inputs](https://just-api.ai/save-gpt-4o-answers) in the browser, without code. Your key and your texts go to OpenAI only.

Your agent lives in a builder? There is a page for each: [n8n](https://just-api.ai/n8n-gpt-4o-shutdown) (and [a workflow that finds all affected steps](https://github.com/indierob/just-api-plugin/tree/main/n8n) inside your n8n), [Make](https://just-api.ai/make-gpt-4o-shutdown), [Zapier](https://just-api.ai/zapier-gpt-4o-shutdown), [Bubble and FlutterFlow](https://just-api.ai/bubble-gpt-4o-shutdown), [Dify](https://just-api.ai/dify-gpt-4o-shutdown), [Flowise](https://just-api.ai/flowise-gpt-4o-shutdown), [Azure OpenAI](https://just-api.ai/azure-gpt-4o-retirement), [other agent platforms](https://just-api.ai/gpt-4o-gpt-4-1-agent-platforms).

## Gemini 2.5: another model answers since December

Since 1 December 2026 Google lets `gemini-3.5-flash-lite` answer for `gemini-2.5-flash`, and `gemini-3.8-flash` for `gemini-2.5-pro`, without an error. Agents with tools can stop with `Function call is missing a thought_signature`. [The errors, the library versions that are concerned, and the code](https://github.com/indierob/just-api-plugin/tree/main/gemini-errors).

## Errors of the Claude API

[65 messages, what causes them and what to change](https://github.com/indierob/just-api-plugin/tree/main/claude-errors), with the ones that come after a move to Opus 5.6 or Sonnet 5.6 first.

## Testing an agent

For an agent, Claude reads its prompt and tools from your code, drafts a test, shows you the tasks with their right outcomes, and asks before it starts a run. The program in this plugin then runs every task on both models against a simulated copy of your tools. Your real tools and APIs are never called.

An example from start to end: https://just-api.ai/claude-code

To test every change of an agent, in Claude Code or in GitHub Actions: https://just-api.ai/agent-regression-test

```yaml
- uses: indierob/just-api-plugin@main
  with:
    test: agent/just-api.json
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

For your commits, both models make past changes of your repository again in separate copies, and your own tests decide: https://just-api.ai/own-commits

For your bugs, the program goes back from each fix to the commit that brought the bug in, and lets both models review it: https://just-api.ai/own-bugs

To let Haiku review each pull request for one or two cents, in one comment that every push renews. Free, without a license: https://just-api.ai/claude-code-review-haiku-5-5

```yaml
- uses: indierob/just-api-plugin/review@main
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

For your Claude Code costs, the program adds up the transcripts on your machine. It calls no model and sends nothing: https://just-api.ai/claude-code-subagent-costs

The folder `haiku-agents` is a second plugin: seven subagents for Claude Code that run on Haiku 5.5, with the results of our test: https://just-api.ai/claude-code-subagents-haiku-5-5

## What we measured with it

Claude Haiku 5.5 against Claude Sonnet 5.6, on invented companies with simulated tools. Code checked what the agent did, no model graded another.

| Test | Haiku 5.5 | Sonnet 5.6 |
| --- | --- | --- |
| [54 tasks of six agents](https://just-api.ai/haiku-5-5-vs-sonnet-5-6) | 268 of 270 right | 270 of 270, at 12 to 16 times the cost |
| [69 tasks with the tools of 12 public MCP servers](https://just-api.ai/haiku-5-5-mcp-servers) | 342 of 345, $1.69 per 1,000 tasks | 341 of 345, $20.82 per 1,000 tasks |
| [Five agents with short instructions](https://just-api.ai/haiku-5-5-prompt) | 113 of 150, and 150 of 150 after six changes to the text | 125 of 150, and 150 of 150 after the same changes |

Where Haiku 5.5 failed, one or two sentences often fixed it:

- ["Free cancellation up to 24 hours before"](https://just-api.ai/haiku-5-5-free-cancellation): it asked for the late fee in 24 of 75 cancellations that were in time. With "until" instead of "up to": none.
- [A search that finds nothing](https://just-api.ai/haiku-5-5-empty-search): 61 of 120 right, and 120 of 120 with two sentences added.
- [Old notes from earlier sessions](https://just-api.ai/haiku-5-5-old-notes): 63 of 100 right, and 100 of 100 with one rule added.

You can [check your own prompt for these gaps](https://just-api.ai/haiku-5-5-prompt-check) in the browser, free and without an account.

## What you need

Claude Code, signed in or with an API key, and Node 20 or later.

The model runs are billed to your own Claude account. The first two tasks of each test, and two commits or two bugs per run, are free. More need a license, $99 once for your company: https://just-api.ai/runner. The program's `trial` command takes the limit away for 14 days, free and without an account.

## What it runs and what it sends

- It writes a folder `just-api-test` in your project with the test and the reports.
- It runs `node` with the program in `skills/cheaper-model/program`. It installs nothing.
- For each test run, the program starts `claude` in an empty temporary folder. Your settings files are left out, and the simulated tools are the only ones it may use. They are served on your own machine.
- For past commits, it starts `claude` in temporary copies of your project without git history, and then runs your tests there. Your files, branches and history stay as they are. It writes `just-api-commits.json` and `just-api-commits.html` in your project.
- For past bugs, it starts `claude` in such copies too. There the models can only read, and none of your code runs. It writes `just-api-bugs.json` and `just-api-bugs.html` in your project.
- If you give it the address of an API document instead of a file, it downloads that document.
- Your prompt, tools and results go only to Claude, through your own account.
- A license key is saved in `~/.just-api-license`, or read from `JUST_API_LICENSE`. With a key, a run of more than two tasks, commits or bugs sends the key to https://just-api.ai/api/license to check it, and nothing else. Without a key, nothing is sent to us. The `trial` command asks the same address for a free key and sends nothing about your project.

Privacy: https://just-api.ai/privacy

## If something goes wrong

- "Claude answered with an error": check that `claude` works in the same terminal and is signed in.
- A right outcome in the test is wrong: correct `just-api.json` and ask Claude to judge the same runs again. This costs nothing.
- More tasks than the program runs: without a license a run covers the first two.

Questions: hello@just-api.ai
