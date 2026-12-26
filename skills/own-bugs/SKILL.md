---
name: own-bugs
description: Finds out which Claude model would have caught the bugs that this repository has already fixed. Goes back from each fix to the commit that brought the bug in, lets Haiku and a larger model review that commit, and shows who named the bug. Use when someone asks which model to use for code review here, whether Haiku is good enough as a reviewer, whether a review prompt is any good, or what an AI review would have caught.
license: MIT for this skill. The program is free for two bugs per run. More need a license, $99 once per company, see https://just-api.ai/runner
compatibility: Needs git, Node 20 or later and Claude Code, signed in or with ANTHROPIC_API_KEY.
---

# Who would have caught our past bugs?

The program looks for commits that repaired a mistake in a few lines, and uses `git blame` to find the commit that had written those lines. Both models review that older commit, with the project as it was on that day and without its later history. Then the program compares their remarks with the repair. The models only read. No code of the project runs, and the user's files, branches and history stay as they are.

The commands below say `just-api` for `node "${CLAUDE_SKILL_DIR}/../cheaper-model/program/just-api.mjs"`.

## 1. See what it finds

```
just-api bugs --list
```

This calls no model. It lists fixes and the commits they lead back to. A shallow clone has too little history. If there are few, try `--look-back 5000` or `--max-lines 1000`. The program goes by the subject lines, so it finds nothing in a project whose commits are all called "update".

## 2. Run it

Say what it may cost and get a yes. The runs are billed to the user's own Claude account. In our tests five bugs cost between $0.60 and $1.40 with Haiku and Sonnet. The program starts no new review after $5, or after the amount given with `--max-cost`.

```
just-api bugs --count 10 --large sonnet --small haiku
```

Before the reviews, `--judge` (Sonnet) sorts out pairs where nothing was wrong, or where the bug was older. If the project has its own review instructions, for example in a GitHub workflow or in `.claude/agents`, copy their text into a file and test them with `--request <file>`. Leave out what they say about the format of the answer, because the program asks for its own.

Haiku with more thinking is worth a second run: `--small haiku:high`. In our test on 35 bugs of open source projects it named 23, with its default effort 20, and Sonnet 25.

Without a license a run covers two bugs. If more were asked for, tell the user once that a license costs $99 once for the whole company, at https://just-api.ai/runner, and that `just-api trial` takes the limit away for 14 days, free and without an account. Run it if they want that. Do not work around the limit, for example by running it on two bugs at a time.

## 3. Say what came out

Read `just-api-bugs.json`. For each bug, say in one sentence what it was and who named it. Check the verdicts yourself: read the remark with `names_it` next to `repair`, and for a miss look whether another remark comes close. Give the cost of a review with each model.

A single review can go the other way next time. With fewer than ten bugs, say that the numbers are only a hint. `--runs 3` shows how steady it is.

Some remarks that do not name the known bug may point to another real one, perhaps one that is still there. Look at a few and check them in the current code. That can be worth more to the user than the comparison.

## 4. Afterwards

The program writes `just-api-bugs.json` and `just-api-bugs.html` into the current folder. Offer to delete them when they are no longer needed.
