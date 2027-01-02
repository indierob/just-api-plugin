# OpenAI errors after you change `gpt-4o` to `gpt-6-luna`, and the request that works

`gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` answer until 14 January 2027. `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `o3` have been off since 11 December 2026 ([OpenAI's list](https://developers.openai.com/api/docs/deprecations)). OpenAI's newer models refuse settings that the old ones took, and an answer names only one of them. So the errors come one after another.

| Error | When | What to do |
| --- | --- | --- |
| ``The model `gpt-5` has been deprecated, learn more here: https://platform.openai.com/docs/deprecations`` | The model is off. Status 404, code `model_not_found` | [Another model](https://just-api.ai/openai-model-has-been-deprecated) |
| `Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.` | Every GPT-6 model on Chat Completions | The other name. You never wrote `max_tokens`? Then a library [knows GPT-5, but not GPT-6](https://just-api.ai/gpt-6-reasoning-model-check) |
| `Unsupported parameter: 'temperature' is not supported with this model.` | While the model reasons, and it does unless you say `none`. `top_p` too | Take it out, or `reasoning_effort: "none"` where the model takes that |
| `On this model, function tools conflict with the default 'reasoning_effort' in Chat Completions.` | GPT-5.6 and GPT-6 models with tools | `reasoning_effort: "none"`, or the Responses API. [Which way is open for your model](https://just-api.ai/openai-function-tools-reasoning-effort) |
| `Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions.` | The same error, until about 22 December 2026 | The same |
| `System.ClientModel.ClientResultException: HTTP 400 (invalid_request_error: ) Parameter: reasoning_effort` | The same error in .NET: Microsoft.Extensions.AI, Agent Framework, Semantic Kernel | `Reasoning = new() { Effort = ReasoningEffort.None }` in the `ChatOptions`. [All three, old and new releases](https://just-api.ai/openai-function-tools-reasoning-effort#csharp) |
| `Unsupported value: 'reasoning_effort' does not support 'none' with this model. Supported values are: 'low', 'medium', 'high', and 'xhigh'.` | GPT-6 Astra, GPT-6.1 Sol, GPT-6.2 Sol and Astra, GPT-6.3 Astra | With tools: the Responses API. Without tools: `low` |
| `Unsupported parameter: 'stop' is not supported with this model.` | GPT-6 Luna and GPT-6.3 Astra | Take it out, and cut the answer in your own code |
| `TypeError: 'NoneType' object is not subscriptable`, `KeyError: 'content'`, `Cannot read properties of undefined (reading '0')`, or an empty text | In the Responses API, where the code reads `output[0].content[0].text`. A model that reasons can put a reasoning item first | `response.output_text` with OpenAI's library. Over HTTP: [take the items by their type](https://just-api.ai/openai-empty-response) |
| `ModuleNotFoundError: No module named 'httpx'` | `openai` 3.0 for Python (12 August 2026) brings `httpx2` and no longer `httpx` | Your file: `import httpx2 as httpx`. A library: `pip install httpx`. [All of it](https://just-api.ai/openai-python-3-httpx2-errors) |
| ``TypeError: Invalid timeout: expected a number, `None`, a tuple or `httpx2.Timeout` `` | The same update. A `httpx.Timeout` in `OpenAI(timeout=…)` | `httpx2.Timeout(…)` or `openai.Timeout(…)` |
| `Connection error.` with `CERTIFICATE_VERIFY_FAILED` below it | The same update. `openai` 3 takes the certificates of the machine, and a small container has none | [Install `ca-certificates`](https://just-api.ai/openai-python-3-httpx2-errors#certificates) |
| `ValueError: OpenAI is retiring 'gpt-4o-mini-tts' on January 6, 2027. Use openai.TTS(model="gpt-realtime-2.1-mini") instead. Realtime may rephrase the input.` | LiveKit Agents 1.9.8 for Python (31 December 2026), as soon as your code names `tts-1`, `tts-1-hd` or `gpt-4o-mini-tts` | The new model, and another voice in place of `nova`, `onyx` or `fable`. [All the ways](https://just-api.ai/openai-tts-shutdown#livekit) |

GPT-6 Luna is OpenAI's replacement for GPT-4o and GPT-4.1. This request has tools, and it takes a temperature because the model does not reason:

```python
client.chat.completions.create(
    model="gpt-6-luna",
    reasoning_effort="none",
    messages=messages, tools=tools,
    temperature=0, max_completion_tokens=800)
```

## One function for every old request

It gives an old name a model that answers, and takes out what that model refuses. Requests for current models stay as they are.

Python, [old_models.py](old_models.py):

```python
from old_models import current_model

client.chat.completions.create(**current_model(request))
```

JavaScript, [old-models.mjs](old-models.mjs):

```js
import { currentModel } from './old-models.mjs';

await client.chat.completions.create(currentModel(request));
```

Each is one short file without dependencies, free to use and to change. An `openai` package that does not know `reasoning_effort` yet raises `TypeError`, for example 1.39.0. Update it, or pass the new names in `extra_body`.

We sent 32 GPT-4o requests to a server of our own that follows OpenAI's rules, one for every mix of `temperature`, `max_tokens`, `stop`, `presence_penalty` and tools. With only the name changed it refused 31. After the function it refused none. We have not sent them to OpenAI.

Which files in your project name an old model? This command calls no model and sends nothing:

```
npm install -g https://just-api.ai/just-api.tgz
just-api models
```

## It runs. Is the answer still right?

A new model can call another tool, or stop earlier, and gives no error. [Save the answers of the old model](https://just-api.ai/save-gpt-4o-answers) before 14 January and compare them with the new one. An agent with tools needs [a test of what it does](https://just-api.ai/agent-regression-test).

The words of the errors are from public reports of December 2026, the rules from [OpenAI's documentation](https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra). Something is wrong? hello@just-api.ai. We are not connected with OpenAI.

Which model ends next, at OpenAI, Anthropic, Google and on the platforms for agents: [forty dates, and a calendar to subscribe to](https://github.com/indierob/just-api-plugin/tree/main/shutdown-dates).
