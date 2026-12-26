---
name: cheaper-model
description: Finds out which tasks of an AI agent in this project a cheaper Claude model can do, and what its prompt is missing where that model fails. Reads the agent's prompt and tools from the code, runs its tasks on two Claude models against a simulated copy of its tools, and compares the changes each one made. Use when someone asks whether their agent, bot or tool-calling feature can run on Haiku, wants to lower what it costs on the Claude API, or wants to move it from Haiku 4.5 or from Sonnet or Opus to Haiku 5.5.
license: MIT for this skill. The program in it is free for the first two tasks of each test. More tasks need a license, $99 once per company, see https://just-api.ai/runner
compatibility: Needs Node 20 or later and Claude Code, signed in or with ANTHROPIC_API_KEY.
---

# Can this agent run on a cheaper Claude model?

You test the agent in the user's project with the program `just-api`. It plays the agent's tools from invented records in memory. The real tools and APIs are never called. Each model does the same tasks several times, and code compares what each run changed.

Every model run is billed to the user's own Claude account. Say what a run may cost and get a yes before you start one.

## 1. Find the agent

Look in the code for the calls to Claude: the system prompt, the tool definitions, the model ID, the effort. If there are several agents, ask which one, or take the one the user named.

If the agent has no tools, or none that read or change records, stop and say that this program does not fit. If it runs on a model of another company, say that the program tests Claude models only, and offer to compare two of them.

## 2. Write its prompt and tools to files

Make a folder `just-api-test` in the project.

- `just-api-test/prompt.txt`: the system prompt exactly as the model gets it. Fill in what the code adds, such as the date or the customer, with example values that also fit the records of the test.
- `just-api-test/tools.json`: a list of the tool definitions as the model gets them, each with `name`, `description` and `input_schema`. When the code builds them from functions or schemas, print them with a short script. Do not rewrite a name or description. The wording is part of what is tested.

If the tools are an OpenAPI document, use that document instead.

## 3. Draft the test

The program comes with this skill, in the folder `program` next to this file. It has no other packages to install.

```
cd just-api-test
node "${CLAUDE_SKILL_DIR}/program/just-api.mjs" init tools.json --instructions prompt.txt
```

The commands below say `just-api` for `node "${CLAUDE_SKILL_DIR}/program/just-api.mjs"`.

`init` asks Claude Sonnet for a draft and writes `just-api.json`: records, rules for the tools, and up to seven tasks, each with the right outcome. It takes one to three minutes and usually costs less than $0.20.

The manual explains every field: `${CLAUDE_SKILL_DIR}/program/README.md`

## 4. Correct the draft

This decides whether the result is worth anything. Read `just-api.json` against the code and the prompt.

- Is each task something this agent really gets? Replace the ones that are not, and use real wording from the project's tests, logs or docs where there is some. Leave out personal data.
- Is each `expected` outcome the only right one under the prompt? If a reasonable person could decide otherwise, change the request until there is one answer.
- Do the records have the fields the real tools return?
- Do the `rules` match what each tool does: which fields it changes, when it refuses, how many rows a list returns?

Put the two tasks that matter most first. Without a license a run covers only the first two.

Then show the user the tasks and their right outcomes in a short table, and ask whether they are right.

## 5. Run it

Compare the model the agent uses now with the cheaper one:

```
just-api run --from claude-sonnet-5-6 --to claude-haiku-5-5
```

`--from` is the model ID in the code. Each task runs five times on each model. The program starts no new run after $5, or after the amount you give with `--max-cost`. In our tests a run of five to seven tasks cost between $0.14 and $1.42.

If the program says that some tasks were left out for lack of a license, tell the user once: which tasks those are, that a license costs $99 once for the whole company, and that it is sold at https://just-api.ai/runner. Tell them also that `just-api trial` takes the limit away for 14 days, free and without an account, and run it if they want that. It asks just-api.ai for a key and sends nothing about the project. Do not work around the limit, for example by splitting the test. The user saves a key with `just-api license <key>`. Give them the whole command with the path of the program.

## 6. Say what came out

Read `report.json`, and open the runs that went wrong in `report.html`. Tell the user for each task what to do and why, with the number of right runs and the cost on both models. Then say what 1,000 such tasks cost on each.

Code compares only what each run changed. So also read some replies of the cheaper model in `report-runs.json`, and say so if they state something that neither the prompt nor the records support, such as a price or a promise.

A wrong result can come from the test. Before you blame a model, check whether its outcome was in fact allowed. If so, correct `just-api.json` and run `just-api report`, which judges the same runs again at no cost.

Five runs show large differences, not rare failures. If some tasks were not run, the result says nothing about them. Say both.

## 7. If the cheaper model failed

```
just-api improve
```

It finds what the prompt or the tool descriptions leave open, writes the missing sentence, and tests it on all tasks and on new cases. In our tests it cost between $0.12 and $1.46 with Haiku 5.5. Ask before you start it.

Show the user the sentences it suggests. A reason that starts with "New rule" means that the sentence states a rule the prompt did not have, so the user has to confirm it.

## 8. Change the code

Only when the user asks for it. Change the model ID and the prompt, and only for the tasks that passed. Haiku 5.5 refuses some settings that older models accept, such as `budget_tokens` and any `temperature` other than the default. The list and a converter are at https://just-api.ai/haiku-4-5-vs-haiku-5-5. It also costs five times as much in requests with more than 100,000 prompt tokens.

Leave the folder `just-api-test` in the project if the user wants to repeat the test later. Otherwise offer to delete it.
