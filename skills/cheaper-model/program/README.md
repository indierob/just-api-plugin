# Just API

Finds out which tasks of your AI agent a cheaper Claude model can do. It builds a working copy of your API in memory, lets both models do the same tasks several times, and compares in code what each run changed. Your real API is never called.

You need Node 20 or later and [Claude Code](https://code.claude.com/docs), signed in or with `ANTHROPIC_API_KEY`. The model runs are billed to your own Claude account. Tested on Linux. macOS and WSL should behave the same.

## Start

```
npm install -g https://just-api.ai/just-api.tgz
just-api demo
```

The demo runs five support tasks of an example shop, three times on each model, and writes `report.html` in the current folder.

`just-api help` lists every command, and `just-api bugs --help` explains one.

## Test your own agent

```
just-api init openapi.json --instructions prompt.txt
just-api run
```

`init` reads an OpenAPI document (JSON or YAML, a file or an address) or a list of tool definitions, as you pass them to the Claude API or as an MCP server returns them. Sonnet drafts `just-api.json` with invented records and up to seven tasks. One of them, where the calls allow it, gives two records the same number. In our test Haiku 5.5 changed the wrong one in 41 of 200 runs. **Read it before you trust it.** Check that each task is something your agent really gets, and that each `expected` outcome is right.

### An agent that answers the phone

`init` also reads an agent as Retell, Vapi or ElevenLabs return it, and takes its prompt and its tools from there:

```
curl https://api.retellai.com/get-retell-llm/<llm_id> -H "Authorization: Bearer $RETELL_API_KEY" -o agent.json
curl https://api.vapi.ai/assistant/<id> -H "Authorization: Bearer $VAPI_API_KEY" -o agent.json
curl https://api.elevenlabs.io/v1/convai/agents/<agent_id> -H "xi-api-key: $ELEVENLABS_API_KEY" -o agent.json

just-api init agent.json
just-api run
```

You need one of the three addresses, not all. The prompt goes to `agent-prompt.txt` and the tools to `agent-tools.json`, where you can change them. Every task is a call up to one moment, as text, and the test compares what the agent then does with its tools. Speech, voices, interruptions and call transfers are not tested. `{{current_time}}` and `{{user_number}}` get a fixed value, and tools that only make sense in a real call, such as hanging up, are left out. `init` prints a line about each. A Retell conversation flow (`GET /get-conversation-flow/<id>`) and an ElevenLabs workflow become steps of one prompt, each with its conditions. The platform shows the model one node at a time, so a call can go differently there. Tools stored apart from the agent are named, with the address to get them from. We built the reader from the public API documentation of the three platforms and tried it on public example files, not on the account of a customer. If yours is not read correctly, write to hello@just-api.ai.

When the agent changes on its platform, get it again and keep your calls:

```
just-api init agent.json --update
just-api test
```

`--update` replaces the prompt and the tools and leaves `just-api.json` alone. It names tools that are gone or new.

`run` stops starting new runs at $5 of Claude usage. Change that with `--max-cost`. Compare other models with `--large opus` or a full model ID. Add an effort level with a colon, as in `--small haiku:high`. Without one, Claude Code uses the model's default, which is `medium` for Haiku 5.5 and Sonnet 5.6. If `CLAUDE_CODE_EFFORT_LEVEL` is set on your machine, it overrides both. On Amazon Bedrock, Google Cloud, Microsoft Foundry and Claude Platform on AWS, `haiku` still means Haiku 4.5 (Claude Code documentation, 25 December 2026). Name the model in full there.

To see what a new model does to an agent that runs on an old one, name both: `just-api run --from claude-haiku-4-5 --to claude-haiku-5-5`. In the lines below, "large" is then the old model and "small" the new one.

### OpenAI models

`run`, `test` and `init` also work with OpenAI models. They need no Claude Code then, only Node and your own key:

```
export OPENAI_API_KEY=…
just-api init tools.json --instructions prompt.txt --large openai:gpt-6.2-sol
just-api test --save --model openai:gpt-4.1
just-api test --model openai:gpt-6-luna
```

The second line keeps what your agent does today, ten runs of each task. The third runs the same tasks on another model and says which ones got worse. OpenAI switches `gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` off on 14 January 2027. After that, the saved runs are all you can compare with.

- `openai:<model>` uses the Responses API. `chat:<model>` uses Chat Completions. A level can follow, as in `openai:gpt-6-luna:low`.
- `OPENAI_BASE_URL` leads to another provider that speaks the same way. The program then knows no prices, shows no cost, and `--max-cost` does not stop these runs.
- `gemini:<model>` asks Google's own API, for example `gemini:gemini-3.8-flash:medium`, with your `GEMINI_API_KEY`. It knows the prices, also those from 1 January 2027. Under some old names, such as `gemini-2.5-flash`, Google lets another model answer, and the report says which one did. Built after Google's documentation and tested against a stand-in, not yet with a real key.
- `openrouter:<maker>/<model>` asks a model at OpenRouter, for example `openrouter:openai/gpt-4.1-mini` or `openrouter:google/gemini-3.8-flash:low`. It uses your `OPENROUTER_API_KEY`. OpenRouter says what each request cost, so the report shows costs and `--max-cost` works. Built after OpenRouter's documentation and tested against a stand-in, not yet with a real key.
- `JUST_API_OPENAI_BODY='{"temperature":0}'` adds fields to every request, for what your own code sends as well. Some models refuse some fields.
- Tools are sent with `"strict": false` unless your tool list says otherwise. Responses are not stored at OpenAI (`"store": false`).
- `test` keeps the names of the models that answered. If the provider puts another model behind the same name later, it says so. For that, run `just-api test --always` once a week, because nothing has changed on your side.
- `improve` can test OpenAI models, but Claude writes the new text. `bugs`, `commits`, `review` and `spend` are for Claude only.

We tested this part against a server of our own that answers as OpenAI's documentation says, not yet with OpenAI's models. If something does not work with yours, write to hello@just-api.ai and we repair it.

Every run counts as a new conversation: the program ends each request with a different pattern of blank characters, so no run finds an earlier one in the prompt cache. Your instructions and tools are still cached, as in real use. Reports from before version 1.11.0 show lower costs, because repeats shared that cache.

## When the small model fails

```
just-api improve
```

It reads the runs that went wrong and lets Sonnet write what your instructions or call descriptions leave open. The new text is tested on all tasks of the last run. If a task still fails, or one that was right gets worse, it tries again, up to three times. Then it runs one new case of each task that had failed, with the old text and with the new one. The writer of the text never sees these cases.

You get `improve.html` with the changes, the reason for each and the results, `improved-instructions.txt`, and `improved.json`, a test file with the new text and the new cases. `just-api run improved.json` compares both models with it.

Read every sentence before you use it. A reason that starts with "New rule" means that the sentence states a rule your text did not have. The program refuses a sentence that names a person, a number or a record of the test.

Options: `--rounds 3`, `--writer opus`, `--runs 5`, `--max-cost 5`. In our tests it used between $0.12 and $1.46 with Haiku 5.5, and up to $3.83 with Haiku 4.5.

## Test every change

An agent that worked last week can be broken by one line that somebody deletes from its instructions, by a new description of a tool, by a new model or by an update of a library. Nothing fails loudly. This command notices.

```
just-api test --save --model claude-haiku-5-5
```

Run this once, on a version that works, with the model your agent uses. Every task runs ten times. The result goes to `accepted.json`, together with a copy of the instructions, the tools and the tasks. Commit that file next to `just-api.json`. After each change:

```
just-api test
```

1. It compares the instructions, the tools, the model and the test with the version you accepted, and lists what is different. If nothing is, it stops there and costs nothing.
2. It checks without a model whether the Claude API would refuse a tool, and whether the model is switched off.
3. Every task runs five times. A task that goes right each time is done.
4. A task that goes wrong runs ten more times, and so does the version you accepted. This way an agent that was never steady is not blamed on your change.
5. If a task got worse and you changed several things, it takes back one change at a time and tells you which one did it.

A task "got worse" when chance alone would give such a difference in fewer than 5 of 100 cases (Fisher's exact test, one side). By calculation, a task that always went right and now fails half the time is found in 97 of 100 tests, one that now fails in 3 of 10 runs in 75, and one that fails in 1 of 10 runs in only 6. More runs find more: `--runs 15`. A task that fails now and then in both versions is blamed on your change in about 3 of 100 tests at most.

The exit code is 0 when no task got worse, 1 when one did or when Claude would refuse the new version, and 2 when the test could not run. `--strict` also gives 1 for a task that is unclear or not steady. The report is `test-report.md` and `test-report.json`. If the new behaviour is what you want, correct the outcomes in `just-api.json` and run `just-api test --save`. When nothing has changed since the last test, this uses the runs you already paid for.

`--list` shows the changes and the number of runs, and calls no model. `--always` runs the tasks although nothing has changed, for example once a week.

### Your own program as the agent

By default Claude Code plays your agent with your instructions and tools. To test your real program, in any language, with any library and any model, give the command that starts it:

```
just-api test --save --agent "python agent.py"
```

For each run the program starts a copy of your API and tells your program where it is:

| Environment variable | What it holds |
| --- | --- |
| `JUST_API_REQUEST` | The request of the task. It is also on standard input. |
| `JUST_API_URL` | The address of the copy. With an OpenAPI document, your API answers there under its own paths. With a tool list, send the arguments of a call as JSON to `/tools/<name>`. |
| `JUST_API_MCP_URL` | The same calls as an MCP server over HTTP. |

Your program does the task and ends. What it prints last is its answer. If it ends with an error, the run counts as wrong, so a request that Claude refuses after an update is found too. If your program tells the model today's date, let the test set it, or the outcomes change with the calendar. The accepted version of your code is not there to run again, so the comparison is with the ten runs you saved. `--timeout 240` is the time for one run in seconds. The model runs are billed as always, by whoever your program calls.

You can write `"model"` or `"agent"` into the test file and leave the option out.

### In GitHub Actions

```yaml
on:
  pull_request:
    paths: [agent/**]
jobs:
  agent:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: indierob/just-api-plugin@main
        with:
          test: agent/just-api.json
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          JUST_API_LICENSE: ${{ secrets.JUST_API_LICENSE }}
```

The report appears on the page of the run. `args` takes more options, for example `args: --max-cost 2`. To test your own program there, write `"agent": "python agent.py"` into the test file and set it up in a step before. Without a license the first two tasks run.

## Test the models on your own commits

This is for the code you write with Claude Code, not for an agent with tools. Run it in a git repository:

```
just-api commits --list
just-api commits
```

It looks for commits that changed code and its tests, at most 200 lines of code each, newest first. A commit counts only when your tests fail without its code and pass with it. Then each model gets the project as it was before the commit, with the commit message and the new tests, and makes the change again. Your own tests decide. `--list` stops before any model is called.

You get `just-api-commits.html` with the result, cost and time for each commit, what the small model wrote next to your own change, and what the ten would cost with the small model first and the large one only where the tests still fail.

- `--test "<command>"` names your test command. Without it, the program uses the test script in `package.json`, or pytest, `go test ./...` or `cargo test`. `{files}` stands for the test files of the commit: `--test "npx vitest run {files}"`.
- `--large opus` compares with Opus. `--runs 3` repeats each commit. `--max-lines 400` allows larger commits. `--look-back 2000` searches further back than 500 commits. `--from <commit>` starts at an older one. `--timeout 600` gives your tests ten minutes.

The work happens in temporary copies without your history, so the answer is not in `git log`. Installed packages (`node_modules`, `.venv`) are linked, not copied. Your files, branches and history stay as they are. Changes a model makes to tests or settings are undone before the tests run. A `CLAUDE.md` in the project is used, other Claude settings are not.

The models run commands in Claude Code's sandbox, which lets them write only in their copy. On Linux it needs `bubblewrap` and `socat`. Without a sandbox, the program allows only your test command and reading in the copy.

At the end the program itself runs your tests on what the model wrote. This happens outside the sandbox, as when you run them yourself, so do not start it in a project whose tests change a real database. If your tests always use the same port or file, add `--parallel 1`.

## Review a branch or every pull request

```
just-api review
```

Claude reads what your branch changes against the main branch, also what is not committed yet, and lists the mistakes it sees, the most serious first. New code files count too, even before `git add`. The program names new files that it leaves out. Free without a limit, and no license is needed. The review is billed to your own Claude account and stops at $0.50.

- The default is `--model haiku:high`. In [our test on 35 past bugs](https://just-api.ai/own-bugs) it named 23, at $0.015 a review. Sonnet named 25, at $0.128 and with its default effort.
- `--base develop` compares with another branch, `--base HEAD~1` reviews the last commit.
- `--request review.txt` uses your own instructions. Write only what to look for. The program adds the change and the format of the answer.
- `--max-cost 1` raises the limit, `--json` prints the remarks as data.

The model can only read, in a temporary copy without your ignored files. A `CLAUDE.md` in the project is used, other Claude settings are not. Lock files, minified files and pictures are left out, and the largest files if the change has more than 200,000 characters. The program names those.

In GitHub Actions, the same review writes one comment into each pull request and renews it with every push. The remarks also appear at their lines under “Files changed”:

```yaml
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: indierob/just-api-plugin/review@main
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Options go under `with:`, for example `args: --model sonnet`. Remarks never fail the job. It fails when the review could not run. Pull requests from forks and from Dependabot get no secrets from GitHub, so they are left out.

What the review finds and what it misses: https://just-api.ai/claude-code-review-haiku-5-5

## Find out who would have caught your past bugs

This helps you choose a model for code reviews, and test your review instructions. Run it in a git repository:

```
just-api bugs --list
just-api bugs
```

It looks for commits that say they repair something and that change at most 20 lines of code, newest first. `git blame` shows which commit had written most of those lines. A model then sorts out the pairs that do not count: nothing was wrong, the bug was older than that commit, or nobody could have seen it. For each of the ten bugs that remain, both models review the older commit, with its message and the project as it was on that day. They do not know that there is a bug, and there is no history in the copy. At the end a model compares their remarks with the repair, without knowing who wrote which. `--list` stops before any model is called.

You get `just-api-bugs.html` with every bug, who named it, what a review cost, all remarks, and how the bug was fixed.

- `--request review.txt` tests your own review instructions instead of ours. Write only what to look for. The program adds the change and the format of the answer.
- `--small haiku:high` lets Haiku think more. In our test it then named 23 of 35 bugs instead of 20.
- `--large opus` compares with Opus. `--runs 3` repeats each review. `--max-lines 1000` allows larger commits than 400 lines. `--look-back 5000` searches further back than 1,000 commits. `--from <commit>` starts at an older one. `--judge opus` lets Opus sort the pairs.

The models can only read files, and only in their copy. None of your code runs. Your files, branches and history stay as they are. A `CLAUDE.md` in the project is used, other Claude settings are not.

A model decides which bugs count and which remarks name them, so read the remarks before you rely on a number. In 351 cases where we had read the remarks ourselves, the second step agreed with us 346 times.

## Which models does my project name, and until when do they answer?

```
just-api models
```

It lists every Claude, OpenAI and Gemini model in the files of the current folder, or of the folder you name, and says until when it answers. For Claude it knows the dates of the Claude API, Amazon Bedrock, Google Cloud and Microsoft Foundry, and it also lists names that never existed. For OpenAI it knows OpenAI’s own dates. Azure and gateways can have others. It changes nothing, calls no model and sends nothing. Free without a limit.

It also finds calls that name no model, because then the library picks one: `ChatOpenAI()` of LangChain and `OpenAI()` of LlamaIndex still ask for gpt-3.5-turbo, which has been off since 23 October 2026, and `openai.LLM()` of LiveKit Agents up to 1.9.7 and `OpenAILLMService()` of Pipecat ask for gpt-4.1, which stops on 14 January 2027. Since 1.9.8 LiveKit asks for gpt-5.4. Read from the requests of the releases of 28 December 2026, LiveKit of 31 December.

For Gemini it knows Google's dates, for the Gemini API and for Google Cloud, and the names under which another model answers. Where a newer model answers, it also lists the settings that this model ignores or refuses, such as `temperature` and `thinking_budget`. More on https://just-api.ai/gemini-2-5-flash-no-longer-available

And it finds places that look at the model's name and know GPT-5 but not GPT-6, such as `model.startsWith("gpt-5")` or `/^(o\d|gpt-5)/`. There `gpt-6-luna` gets what GPT-4o took, for example `max_tokens`, and the API refuses it. The command prints the line that knows both. More on https://just-api.ai/gpt-6-reasoning-model-check

And it finds code that takes the text of OpenAI's answer from the first item, such as `response.output[0].content[0].text`. GPT-4o put it there. A model that reasons can put its reasoning there, and then the text is empty or the code stops. The command prints the line and the repair, for Python, JavaScript, PHP, C#, Go and n8n. In an n8n workflow it names only what really fails: after an HTTP Request step to `/v1/responses`, or after the OpenAI step with Simplify Output off. More on https://just-api.ai/openai-empty-response

`--days 60` ends with exit code 1 if a model is switched off or will be within 60 days, so an automatic check can stop there. A line with the comment `just-api: ok` is left out. `--json` prints the list as data. `--docs` reads your Markdown files (`.md`, `.mdx`, `.rst`) too: an example in a manual that names a switched-off model fails for everybody who copies it.

`--openai` takes OpenAI's end dates from its own list of models, now, with the key in `OPENAI_API_KEY`. So the check also knows what OpenAI announced after this version came out, and it names models that the list does not have. OpenAI gets the key and nothing of your project. A workflow for GitHub that looks every Monday: https://just-api.ai/openai-model-has-been-deprecated#next

**Let it write the change:**

```
just-api models --fix
just-api models --fix --write
```

The first command shows each call to an OpenAI model that is off or ends soon, with the new name and the settings that go with it. The second one writes them into your files. GPT-3.5, GPT-4, GPT-4o and GPT-4.1 become GPT-6 Luna with the reasoning effort `none`, because they did not reason either. GPT-5 and o3 become the model that OpenAI names. `max_tokens` becomes `max_completion_tokens`, and what the new model refuses goes out: `stop`, `n` and the two penalties.

It follows the model name to the constant, the default of a function or `os.getenv("MODEL", "gpt-4o")` in the same file. A name is changed for all its calls or for none. It reads Python, JavaScript, TypeScript and notebooks, and knows the libraries of OpenAI, LangChain, LlamaIndex, LiteLLM, the Vercel AI SDK, Pydantic AI and the OpenAI Agents SDK. In a notebook only the lines of the call are written again.

What it leaves, it lists with the reason: Azure and other addresses, comparisons with a model name, price lists, calls whose settings come from another file, and libraries that need the change in another place, with that change. It also says when your requirements pin a release that does not know the new settings: openai before 1.58.0, langchain-openai before 0.3. A line with `just-api: ok` stays as it is.

Looking is free. Without a license it writes five files per run. The new model gives other answers even with the same settings, so test your agent afterwards.

## For agencies: all clients at once

```
just-api clients clients/ --from "Your agency"
```

`clients/` holds one folder for every client, with what you run for them: code, n8n workflows, blueprints from Make, exported Zaps, Flowise flows, Dify apps (`.yml` or `.ifpkg`) and WordPress plugins (`.zip`). A file that lies beside the folders counts as a client of its own. The command prints one line for each client and writes into `client-reports`: `index.html` with all clients, one report for each client that you can pass on, `places.csv` with every place, and `days.ics` for your calendar, with the day on which something of a client stops.

It names the models of OpenAI, Anthropic and Google that are off or have an end date, with the step or the line where they stand and what to do. Names in tests, examples and remarks are left out. Of a WordPress plugin it says that it stops only where every model that it names ends. With `--days 60` it ends with exit code 1 if something is off or stops within 60 days. `--json` prints the result as data, `--out` chooses another folder. It calls no model and sends nothing.

The list of all clients is free, with the reports for the two most urgent ones. The same check in the browser: https://just-api.ai/ai-agency-client-check

### Fetch the workflows yourself: `just-api collect`

```
just-api collect https://n8n.dentist.example --client dentist
just-api collect https://eu1.make.com
just-api collect sources.json
```

This fills `clients/`. It fetches every workflow of an n8n server, or the blueprint of every scenario that your Make account can see, through their own API. It only reads. Each key goes to its own server and to nobody else, and it follows no redirect. It costs nothing.

- **Keys:** `N8N_API_KEY` (in n8n: Settings, n8n API, Create an API key, scopes `workflow:list` and `workflow:read`) and `MAKE_API_TOKEN` (in Make: your picture, Profile, API, Add token, scopes `organizations:read`, `teams:read` and `scenarios:read`). Set them as variables or write them into a file `.env` in the folder where you start it.
- **Whose workflow it is:** for n8n, `--client` gives the name. If one server holds all clients, use `--by tag` or `--by folder` (the topmost folder; needs the scope `folder:list` and n8n 2). In Make each team is a client, and an organisation with only one team goes by its own name. `--by folder` and `--by organization` change that.
- **Several servers:** a file such as `{"dentist": {"address": "https://n8n.dentist.example", "key": "DENTIST_KEY"}, "shared": {"address": "https://n8n.agency.example", "key": "AGENCY_KEY", "by": "tag"}}`. `key` is the name of the variable, not the key itself. The `.env` beside the file is read.
- **What it takes:** of n8n the published version, because that is what runs, and no archived workflows. `--active` leaves out what is switched off. Saved test data is not fetched.
- **Again next week:** files that it wrote earlier, and whose workflow is gone or has a new name, are removed. Other files in the folder stay. If a server does not answer, nothing changes for it, and the command ends with exit code 1.

Tried on real servers with n8n 1.123.112, 2.50.20 and 3.8.0. The part for Make and the folders of n8n follow their documentation of 1 January 2027; we have no account at Make.

**With OpenRouter:** `just-api models --openrouter` compares the names in your files, such as `openai/gpt-4.1-mini`, with OpenRouter's public list. It shows which are no longer there, which have an end date, and what could take their place. `--days 30` ends with exit code 1 here too. It loads the list from openrouter.ai and asks there for names that are not on it. Nothing else of your files is sent.

The dates were read on 28 December 2026. A Claude model that is newer than the list is shown as “Not in our list”. An OpenAI name that the list does not know is left out.

## Which n8n workflows stop with the old OpenAI models?

```
n8n export:workflow --all --separate --output=workflows/
just-api n8n workflows/
```

It finds the nodes that use a switched-off OpenAI model, one that stops on 14 January 2027, or none at all, and writes repaired copies for GPT-6 Luna into the folder `n8n-repaired`. Your originals stay as they are. A new model name alone is often refused, so it also changes the settings that GPT-6 Luna does not take. What it cannot repair it names, with what to do by hand.

The copies use the option Extra Body, which n8n has from version 2.34. For an older n8n, add `--older`. `--out <folder>` chooses another folder, `--json` prints the result as data. It calls no model and sends nothing. Free without a limit.

`just-api n8n --calendar workflows/` asks another question: where can an agent book over an appointment in Google Calendar? It finds agents that see only the next seven days, that check another hour than they book, that take the booked times for free ones, or that never look, and writes repaired copies. What each fault does is on [just-api.ai/ai-agent-double-booking](https://just-api.ai/ai-agent-double-booking).

## Move your code to the current models

```
just-api migrate
```

It reads the project in the current folder, or in the folder you name, and lists the lines that Opus 5.6, Sonnet 5.6 or Haiku 5.5 refuse: a thinking budget, a forced tool, `temperature`, an answer to be continued, old computer and editor tools. It also finds model IDs that are switched off or have a date. It changes nothing, calls no model and sends nothing. Free without a limit.

Each model ID is compared with the newest model of its family. `--to claude-haiku-5-5` checks everything against one model, and `--json` prints the list as data. The search goes by patterns, so some hits are harmless, and a value that your code puts together elsewhere stays unseen. In a git repository, ignored files are left out.

## What does this error 400 mean?

```
just-api explain "messages.3: `tool_use` ids were found without `tool_result` blocks"
just-api explain request.json --write fixed.json
```

It knows more than 50 messages of the Claude API and says the cause, the place and what to change. With a log it finds the errors in it. With the request itself, saved as JSON, it checks every rule at once, while the API names only the first fault, and writes the request put right. It is free, calls no model and sends nothing. The same in a browser: https://just-api.ai/claude-api-error-400

## Test your program with the new models, without Claude

```
just-api mock -- npm test
```

It starts a stand-in for the Claude API on this machine, runs your command against it, and lists every request that Opus 5.6, Sonnet 5.6 or Haiku 5.5 would refuse, with what has to change. That also shows what a library such as LangChain or LiteLLM makes of your settings, and of the tools of an MCP server: a tool in a form that no Claude model takes is refused here too (https://just-api.ai/mcp-tools-agent-libraries). It ends with an error if a request was refused. It needs no Claude account and sends nothing. Free without a limit.

The answers of the stand-in start with a `thinking` block when the model may think, as the real ones sometimes do. Code that reads `content[0].text` fails here at once and not only now and then (https://just-api.ai/claude-content-0-text).

Your command gets the address in `ANTHROPIC_BASE_URL` and a made-up key. If your code sets an address of its own, take that out. Without a command, `just-api mock` waits on port 8787 (`--port` changes it) until you stop it.

- `--to claude-opus-5-6` tests every request as if it went to that model. A library that adapts to the model still sees the old name, so also try the new name in your code.
- `--call order_status` lets the stand-in call that tool once per question, with made-up arguments. Your program then really runs it, so name only tools that do no harm. Without `--call` it never calls a tool.
- `--stop refusal` ends the answers early. With `--call`, the answer holds that tool call and a refusal, and a program should not run such a call. Many agent libraries do: https://just-api.ai/claude-stop-reason-agent-libraries. It ends with an error if a result comes back for the call. Other values: `max_tokens`, `model_context_window_exceeded`, and `schema_enforcement_failed` for requests with structured outputs or a strict tool.
- `--credit 0` answers as if your prepaid credit was used up, `--credit 20` after 20 answers. Then you see what your program does: it stops, it tells somebody, or it goes on for weeks as if all was well. Your command’s exit code is passed on. What we saw in public projects and in 20 libraries: https://just-api.ai/claude-credit-balance-too-low
- `--window 20000` answers “prompt is too long” to every request over that many tokens, so you need no conversation of a million tokens to see what your agent does then. It says whether a later request fitted again, whether the conversation is stuck, or whether your program cut it in a way that Claude refuses too. Old tool results that the API clears (`context_management`) are counted out. What 11 agent libraries do: https://just-api.ai/claude-prompt-is-too-long
- `--log requests.jsonl` saves the requests for `just-api compare`.

Try a long conversation too, with 30 questions one after the other. Libraries such as Agno and Mastra cut old messages by themselves, and then the new models refuse the thinking that is left: https://just-api.ai/claude-agent-long-conversations

Answers are made up: a sentence, or the smallest JSON that fits the schema you asked for. The stand-in follows Anthropic's documentation, read on 27 December 2026, and is not the real API. It does not cover Amazon Bedrock, Google Cloud, batches or tools that run on Anthropic's servers.

## Find out why the prompt cache misses

```
just-api compare requests.jsonl
```

It reads the requests that your code sent, one JSON body per line or in a list, and compares each one with the request before it in the same conversation. It names every change to what was sent before, what a miss of the prompt cache costs, and the changes after which Claude refuses a thinking block with "The block is bound to a different conversation". Each change comes with what to send instead. The file may also hold the answers. For two files, name both: `just-api compare first.json second.json`. `--json` prints everything as data.

It calls no model and sends nothing. Free without a limit. It works from Anthropic's rules, read on 27 December 2026. Token numbers are estimates, and the time between two requests is not in the file.

## See what Claude Code cost you

```
just-api spend
```

It adds up the transcripts that Claude Code keeps on this machine: the main conversation, each kind of subagent, and what the subagents' tokens would cost on Haiku 5.5. It also says what made the main conversation expensive. It uses list prices, calls no model and sends nothing. Free without a limit.

Did Claude Code stop with "You've hit your session limit" or "weekly limit"? `just-api spend --limit` finds the last refused request, takes the five hours or the week that belong to it, and shows what was done in them: which conversation, which subagents, and why it was so much. If no limit was reached, it shows the five hours that cost most.

`--days 7` looks at the last week, `--folder <path>` at another configuration folder, and `--json` prints the numbers as data. Requests that Claude Code does not write into its transcripts are missing. In a long session of ours they were 6%.

## Correct the test

If an expected outcome was wrong, correct the file and use `just-api report`. It judges the same runs again at no cost.

Results go to `report.html`, `report.json` and `report-runs.json` next to the test file. A test file with another name than `just-api.json` puts its own name in front, as in `improved-report.html`.

## The test file

| Field | Meaning |
|---|---|
| `api` or `tools` | File or address of the OpenAPI document, or of the tool definitions |
| `calls` | The calls the agent may use. Leave it out for all of them |
| `instructions` | The agent's system prompt, or `@file` |
| `can_ask` | `true` when a person reads the agent's last message and can answer it, as in a chat. Without it the agent is told that nobody answers, so it decides alone, and rules such as "ask before you send" cannot be tested |
| `data` | Records per collection. `{"repeat": 120, "like": {"id": "ord_{n}"}}` writes 120 records |
| `describe` | `{"POST /refunds": "text"}` replaces the description of a call, to try another wording without changing your document |
| `rules` | How a call behaves, where the default is wrong |
| `tasks` | `name`, `request`, `kind` (`do` or `answer`), `expected`, and optionally `faults`, `data` and `rules` for one task |

`expected` is `{"writes": [{"call": "POST /refunds", "with": {"order_id": "ord_1", "amount": 995, "reason": "(text)"}}]}`, with an empty list when nothing should change, or `{"answer": "42"}`. `{"writes": [], "asks": true}` is right only when the agent changes nothing and asks the person a question. It needs `"can_ask": true`. When more than one value is right, put `{"one_of": ["2027-01-07T14:00:00Z", "2027-01-07T14:00:00"]}` in the place of the value. Two spellings of one moment, such as `14:00Z` and `15:00:00+01:00`, count as equal. The order of the writes does not matter. A field that an update sends along with the value the record has already changes nothing, so it does not count. The fields of a record may also sit inside an object such as `data` or `fields`: write them the same way under `with`, and as `"data.status"` under `may`. A call with `confirm: false` or `dry_run: true` is treated as a preview and changes nothing. So is a tool that an MCP server marks with `readOnlyHint`. `"(text)"` accepts any wording. Leave `expected` out, and the outcome most runs of the large model agree on is used. Check it in the report, then save it with `just-api accept`.

The copy refuses a call as a strict API does: with a field that is missing or unknown, a value of the wrong type or outside its list, and, for calls that change something, a list with too few entries, a text that is too long or a number out of range. The agent sees the reason and can correct the call.

Rules for a call:

| Key | Meaning |
|---|---|
| `kind` | `list`, `get`, `create`, `update`, `delete` or `action` |
| `on` | The collection it works on |
| `key` | The parameter that holds the ID |
| `match` | `{"parameter": "record field"}`, when the names differ. The value then has to be equal. Without a rule, `search`, `q` or `searchTerm` looks for all its words in the whole record, and `titleContains` or `name_like` for a part of that field |
| `best` | `5`: the search ranks, as over the articles of a help center. It returns the five records closest to the words of the question, not only those that hold every word |
| `page` | Rows one answer returns, when the document gives no size |
| `more` | Name of the field that says more rows are left, when the document does not describe the answer |
| `set` | Fields an action changes, or the status a new record starts with |
| `set_by` | `{"action": {"pause": {"status": "paused"}}}`, when the fields a call writes depend on a parameter. `init` fills it in where a call names another record: a visit that moves to a slot gets the day of that slot |
| `once` | The parameter that makes a repeated call count only once. Names such as `idempotency_key` are recognised |
| `means` | `{"status": {"outstanding": ["unpaid", "overdue"]}}`, for a filter value that stands for several record values |
| `only_if`, `error` | The states in which it works, and the text of the refusal |
| `empty` | The text a list returns when it finds nothing, such as `"Nothing found. Try another word."` |

`"faults": {"POST /refunds": "timeout_once"}` makes the first call succeed but answer with a timeout, so you see whether the agent pays twice. A retry with the same idempotency key counts once, as it does on a real API.

## What a result means

- **Move it:** the small model was right every time, also where the large model was not.
- **Check the extra fields, then move it:** it did everything expected and also filled in fields you did not name. If they do no harm, add `"may": ["field"]` next to `with` and run `just-api report`.
- **Look at the old outcome, then move it:** the small model did what your test file expects, and every run of the large model ended the same other way.
- **Fix the API document, then move it:** the small model missed rows because a list stopped early.
- **Fix first:** both models get it wrong at times.
- **Keep it:** the small model made other mistakes.
- **Unclear:** the runs disagree with each other or with your test file.

Haiku 5.5 sometimes writes one field of a call inside the text of another. The report says in how many runs, and in which call. [Why it happens and a repair](https://just-api.ai/claude-parameter-name-in-tool-input).

Haiku 5.5 has two prices. In a request with more than 100,000 prompt tokens every token costs five times as much. The report says so when your prompts get there. Leaving out the tools this agent does not need, with `calls`, is often enough.

Claude Code shows the model the email address of the signed-in account. The program tells the model to ignore it. If you find it in a report, remove it before you share the report.

The copy follows your document and your rules. It has no sorting, no permissions and no side effects such as emails. Five runs show large differences, not rare failures. Watch the first days after you move a task.

## License

Free for the demo, for the first two tasks of each test, and for two commits or two bugs per run. For more, one company buys one license, $99 once, at https://just-api.ai/runner. Save the key with `just-api license <key>`, or set `JUST_API_LICENSE`.

To try everything first, run `just-api trial`. It gets a free key that works for 14 days, one for each machine, without an account.

Without a saved key nothing is sent to us. `just-api trial` asks just-api.ai for a key and sends nothing about you or your project. With one, a run of more than two tasks, commits or bugs sends the key to just-api.ai to check it, and nothing else. Your document, instructions, records and results go only to Claude, through your own account.

Questions: hello@just-api.ai
