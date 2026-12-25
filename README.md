# Just API for Claude Code

Finds out which tasks of an AI agent in your project a cheaper Claude model can do, and what its prompt is missing where that model fails.

Install it:

```
claude plugin install just-api --marketplace https://just-api.ai/marketplace.json
```

Then ask in your project:

> Can my agent run on a cheaper Claude model?

Other ways to ask:

> Could our support bot run on Haiku 5.5, and what would it save?

> We use Haiku 4.5. What changes if we move this agent to Haiku 5.5?

Claude reads the agent's prompt and tools from your code, drafts a test, shows you the tasks with their right outcomes, and asks before it starts a run. The program in this plugin then runs every task on both models against a simulated copy of your tools. Your real tools and APIs are never called.

An example from start to end: https://just-api.ai/claude-code

## What you need

Claude Code, signed in or with an API key, and Node 20 or later.

The model runs are billed to your own Claude account. The first two tasks of each test are free. More tasks need a license, $99 once for your company: https://just-api.ai/runner

## What it runs and what it sends

- It writes a folder `just-api-test` in your project with the test and the reports.
- It runs `node` with the program in `skills/cheaper-model/program`. It installs nothing.
- For each test run, the program starts `claude` in an empty temporary folder. Your settings files are left out, and the simulated tools are the only ones it may use. They are served on your own machine.
- If you give it the address of an API document instead of a file, it downloads that document.
- Your prompt, tools and results go only to Claude, through your own account.
- A license key is saved in `~/.just-api-license`, or read from `JUST_API_LICENSE`. With a key, a run of more than two tasks sends the key to https://just-api.ai/api/license to check it, and nothing else. Without a key, nothing is sent to us.

Privacy: https://just-api.ai/privacy

## If something goes wrong

- "Claude answered with an error": check that `claude` works in the same terminal and is signed in.
- A right outcome in the test is wrong: correct `just-api.json` and ask Claude to judge the same runs again. This costs nothing.
- More tasks than the program runs: without a license a run covers the first two.

Questions: hello@just-api.ai
