# n8n: find the workflows that stop when OpenAI switches a model off

On 14 January 2027 OpenAI switches off GPT-4o, GPT-4o mini, GPT-4.1 and GPT-4.1 mini. GPT-5 mini, which n8n 2.5 to 3.5.4 takes when a workflow names no model, has been off since 11 December 2026 ([OpenAI's list](https://developers.openai.com/api/docs/deprecations)). A step that asks for such a model ends with:

```
The resource you are requesting could not be found

The model `gpt-4o-mini` has been deprecated, learn more here:
https://platform.openai.com/docs/deprecations
```

Or with no error at all: if its setting "On Error" is "Continue", the workflow stays green, a Text Classifier puts every item into its first category, and an agent hands on an empty answer.

## Find them

[n8n-find-old-models.json](n8n-find-old-models.json) is a workflow for n8n. It reads all workflows of your n8n and lists each step on a model that is off or soon will be, and the steps that hide the error. You get a table to download and one text for your chat or email. It changes nothing, and nothing leaves your n8n.

1. Copy the content of the file, open a new workflow in n8n and press Ctrl+V.
2. In n8n, go to Settings, n8n API, and create a key. The scopes `workflow:list` and `workflow:read` are enough.
3. In the step "All workflows", create a credential with that key and the address of your n8n, for example `https://your-n8n.example.com/api/v1`.
4. Run it and open the step "Steps with an old model". If you activate the workflow (Publish in newer versions), it looks again every Monday at 8:00.

Tried in n8n 1.123.112, 2.50.20 and 3.8.0. n8n Cloud has no API during the free trial.

## Repair them

A new model name alone is often refused: of 94 public templates on these models, 51 still fail after it. Paste a workflow on [just-api.ai/n8n-gpt-4o-shutdown](https://just-api.ai/n8n-gpt-4o-shutdown) and copy back one that runs with GPT-6 Luna. For a whole folder of exported workflows:

```
npm install -g https://just-api.ai/just-api.tgz
just-api n8n workflows/
```

Free, and it runs on your machine.

## Compare the answers

A workflow without an error can still sort a mail into the wrong folder. Your n8n has what you need to see that: each past run holds the question and the answer of the old model.

[n8n-try-new-model.json](n8n-try-new-model.json) is a second workflow. It finds the steps on an old model, takes their questions and answers from past runs, sends the same questions to GPT-6 Luna (or another model) with your OpenAI key, and tells you for each step how many answers are the same. You get a table with old and new answers side by side, with what differs and what to check before you switch, and a file with the old ones.

1. Paste it into a new workflow, as above, and run it once. A built-in example with four invented questions shows you the report. It needs no credential, reads nothing and sends nothing.
2. The n8n key needs the scopes `workflow:list`, `workflow:read`, `execution:list` and `execution:read`. Choose it in "All workflows" and in "Its past runs".
3. Choose your OpenAI credential in "Ask the new model".
4. In "Settings", set `try_the_example` to false, and for a first try `questions_per_step` to 2. Run it and open "Write one message".

It works after 14 January too, as long as n8n still has the runs. By default n8n deletes them [after 14 days](https://docs.n8n.io/deploy/host-n8n/configure-n8n/scaling/manage-execution-data). Steps with pictures are left out. It changes no workflow. The questions go only to OpenAI, and they can hold data of your customers.

### Agents with tools

An agent is compared move by move. For each call that the old model made, the new one gets the same talk up to there, with the results that the tools gave then, and the same tools to choose from. Does it make the same call, with the same values? And at the end, does it say the same? No tool is run, so nothing is booked, paid or sent twice.

What this does not show: how a talk goes on after the new model did something else. For that you need a test in which the tools answer. [We write one for your agent](https://just-api.ai/free-agent-test), free.

n8n does not save the definitions of the tools, so the workflow makes them again from the tool steps. We compared 28 tool steps of 14 types with what n8n really sends: they were the same, except for the descriptions that n8n writes by itself ("Send a message in Gmail"), where the workflow uses similar words. Of 77 agents with tools in public templates, it can read 64. Left out: agents with a tool from an MCP server, with an output parser next to their tools, or with an expression in a tool description that the workflow cannot read.

Tried in n8n 1.123.112, 2.50.20 and 3.8.0 with a stand-in for OpenAI's API, not yet with the real one. If something looks odd, please tell us: hello@just-api.ai

Your prompt does not run in n8n? [Save what the old model answers](https://just-api.ai/save-gpt-4o-answers) before 14 January, and compare in the browser. The page also opens the file of this workflow.

We are not connected with n8n or OpenAI. A mistake? hello@just-api.ai
