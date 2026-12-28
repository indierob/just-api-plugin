---
name: agent-still-works
description: Checks after a change whether an AI agent in this project still does the right thing. Runs the agent's tasks against a simulated copy of its tools, compares with the version that was accepted, and names the change that broke a task. Use when someone changes the prompt, the tools, the model or the libraries of an agent and asks whether it still works, wants regression tests for an agent, or wants such a test in CI or GitHub Actions.
license: MIT for this skill. The program is free for the first two tasks of each test. More tasks need a license, $99 once per company, see https://just-api.ai/runner
compatibility: Needs Node 20 or later, and Claude Code signed in or with ANTHROPIC_API_KEY, unless the project's own program is tested.
---

# Does the agent still do the right thing?

The program `just-api test` runs each task of an agent several times against a copy of its tools in memory. Code checks which records changed. The real tools and APIs are never called. It compares the result with a version that was accepted before.

The commands below say `just-api` for `node "${CLAUDE_SKILL_DIR}/../cheaper-model/program/just-api.mjs"`. The manual, `${CLAUDE_SKILL_DIR}/../cheaper-model/program/README.md`, explains all options under "Test every change".

Model runs are billed to the user's own Claude account. Say what a run may cost and get a yes before you start one.

## 1. A test file

Look for a `just-api.json` in the project. If there is none, make one: follow steps 1 to 4 of the skill `cheaper-model` next to this one (find the agent, write its prompt and tools to files, draft the test, correct the draft). Keep the folder in the repository, not in a temporary place. If the project builds its prompt or tools in code, add a short script that writes `prompt.txt` and `tools.json` from that code, and run it before each test. Otherwise the test checks an old copy.

If the project can start its agent with one command, and the address of its API or tools can be set from outside, test the real program instead: `--agent "<command>"`.

## 2. Accept a version that works

Go to a state of the project in which the agent works, usually the main branch.

```
just-api test --save --model <the model the agent uses>
```

Read the result with the user. A task that is not right in all ten runs is either a wrong `expected` or a real weakness. Correct the first, and name the second. Then commit `just-api.json`, its files and `accepted.json`. `test-report.*`, `test-runs.json` and `report*` belong in `.gitignore`.

## 3. After a change

```
just-api test
```

Exit code 0: no task got worse. 1: at least one did, or Claude would refuse the new version. 2: the test could not run.

Read `test-report.md`. For each task that got worse, say what the agent did instead and which change did it. Suggest a repair that keeps the purpose of the change, for example the missing rule in other words, and run the test again. Do not accept a version with `--save` to make the test pass. That is the user's decision, for the case that the new behaviour is what they want.

A task marked "Not steady" fails now and then in both versions. That is not caused by the change. `just-api improve` can look for the sentence that is missing.

## 4. In CI, when the user wants it

```yaml
- uses: indierob/just-api-plugin@main
  with:
    test: agent/just-api.json
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
    JUST_API_LICENSE: ${{ secrets.JUST_API_LICENSE }}
```

Let it run only for changes to the agent, with `paths` in the trigger. When nothing has changed it calls no model and costs nothing.

Without a license a run covers the first two tasks. If the test has more, tell the user once that a license costs $99 once for the whole company, at https://just-api.ai/runner, and that `just-api trial` takes the limit away for 14 days, free and without an account. Run it if they want that. Do not work around the limit.
