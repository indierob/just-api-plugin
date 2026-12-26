---
name: own-commits
description: Finds out which coding work in this repository a cheaper Claude model can do. Lets Haiku and a larger model make past commits of the repository again in separate copies, and judges both with the repository's own tests. Use when someone asks whether they can code with Haiku here, which model to use for this project in Claude Code, or whether a subagent that writes code can run on Haiku.
license: MIT for this skill. The program is free for two commits per run. More need a license, $99 once per company, see https://just-api.ai/runner
compatibility: Needs git, Node 20 or later and Claude Code, signed in or with ANTHROPIC_API_KEY. On Linux, install bubblewrap and socat first.
---

# Could a cheaper model have made these commits?

The program looks for past commits that changed code and tests together. It gives each model the project as it was before such a commit, with the commit message and the new tests, and then runs the tests. The work happens in temporary copies without git history. The user's files, branches and history stay as they are.

The commands below say `just-api` for `node "${CLAUDE_SKILL_DIR}/../cheaper-model/program/just-api.mjs"`.

## 1. See what can be judged

```
just-api commits --list
```

This calls no model. It runs the project's tests twice for each candidate, so ask first if they take minutes or touch a database or a service. If the program guesses the wrong command, pass `--test "<command>"`. `{files}` in that command stands for the test files of the commit, which saves time in a large project: `--test "npx vitest run {files}"`. If the tests always use the same port or file, add `--parallel 1`.

If it finds nothing, read the reasons it prints. Often the tests need a setup step, or code and tests were committed separately.

## 2. Run it

Say what it may cost and get a yes. The runs are billed to the user's own Claude account. The program starts no new run after $5, or after the amount given with `--max-cost`.

```
just-api commits --count 10 --large sonnet --small haiku
```

Pass the model the user works with now as `--large`, for example `opus`. Without a license a run covers two commits. If more were asked for, tell the user once that a license costs $99 once for the whole company, at https://just-api.ai/runner, and that `just-api trial` takes the limit away for 14 days, free and without an account. Run it if they want that. Do not work around the limit, for example by running it on two commits at a time.

## 3. Say what came out

Read `just-api-commits.json`. Name the commits that the small model could not make and what they have in common, such as their size or the part of the code. Give the cost of both models, and of the small model first with the large one only where the tests still fail.

Passing tests do not make good code. Read a few of the small model's diffs next to the user's own, and say where they are worse. One run for each commit shows a tendency. `--runs 3` shows how steady it is.

## 4. Use it

Only when the user asks. A subagent runs on Haiku with `model: haiku` in its file in `.claude/agents`. The results are strongest for work that tests can check, so let the main conversation run the tests after the subagent and take over where they fail.

The program writes `just-api-commits.json` and `just-api-commits.html` into the current folder. Offer to delete them when they are no longer needed.
