# Gemini errors since another model answers for `gemini-2.5-flash` and `gemini-2.5-pro`

Since 1 December 2026 the Gemini API passes the old names on: `gemini-3.5-flash-lite` answers for `gemini-2.5-flash`, and `gemini-3.8-flash` for `gemini-2.5-pro` ([Google's list](https://aistudio.google.com/docs/deprecations)). There is no error for that. But the new models want things that 2.5 did not, so code that nobody touched can stop. This is about keys from Google AI Studio. Google Cloud passes nothing on and has [dates and errors of its own](#google-cloud-publisher-model-was-not-found).

| Error | When | What to do |
| --- | --- | --- |
| `Function call is missing a thought_signature in functionCall parts.` | 400 on the first request after a tool call | Send the model's turn back exactly as it came, or update the library. Both are below |
| `This model models/gemini-2.5-flash is no longer available to new users.` | 404 for a key that never used Gemini 2.5. The same code works for a colleague | [The new name and the settings that change with it](https://just-api.ai/gemini-2-5-flash-no-longer-available) |
| `models/gemini-flash-latest is not found for API version v1, or is not supported for generateContent.` | 404 after an update to google-genai 3.0 or later, Python and JavaScript. It asks `v1`, and names with `-latest` and `-preview` are only on `v1beta` | `export GOOGLE_GENAI_API_VERSION=v1beta`, or `http_options=types.HttpOptions(api_version="v1beta")`. [Which libraries do it](https://just-api.ai/gemini-model-not-found-api-version) |
| `ModuleNotFoundError: No module named 'httpx'` | The same update. google-genai 3.0 installs `httpx2` and no longer `httpx` | `pip install httpx`, and name it in `requirements.txt` |
| `Requests ending with a model turn are not supported.` | 400 when you start the answer yourself, for example with `{` to get JSON | End with a user turn, and use a response schema |
| `Thinking budget does not map to any valid thinking level.` | 400 for some values of `thinking_budget`, for example 0 | `thinking_level`. 3.5 Flash-Lite takes `minimal`, 3.8 Flash starts at `low` |
| `Malformed_Function_Call` | The prompt asks for XML or YAML text before each tool call | Give the model a tool for its notes |
| `Publisher model … was not found or your project does not have access to it.` | 404 on Google Cloud (Vertex AI), since 20 October 2026 for Gemini 2.5 in new projects, and for the new models in `us-central1` | [A new name and another location](#google-cloud-publisher-model-was-not-found) |
| No error, but `temperature` and `top_p` do nothing | The new models ignore them, with status 200 | Say in the system instruction how fixed the answer must be |

## Missing thought_signature

Gemini puts a signature on its function calls, and the next request must bring it back. For 2.5 that was optional.

**Update these.** The first release that keeps the signature:

| Python | Since | JavaScript | Since |
| --- | --- | --- | --- |
| google-genai | 1.48.0 | @langchain/google-genai | 1.0.3 |
| langchain-google-genai | 3.1.0 | @ai-sdk/openai-compatible | 2.0.7 |
| agno | 2.3.1 | | |
| litellm | 1.80.5 | | |
| openai-agents | 0.6.5 | | |
| strands-agents | 1.27.0 | | |
| pydantic-ai, `OpenAIChatModel` | 2.57.0 | | |

**An update does not help here.** `ChatOpenAI` of LangChain and `OpenAIChatCompletionClient` of AutoGen lose it when they talk to Google's OpenAI-compatible address, in the newest releases of 31 December 2026 too. In LangChain use `ChatGoogleGenerativeAI`. In n8n 1.123.112 an AI Agent with a tool stops with `gemini-2.5-flash`, which is what the node suggests. Choose `models/gemini-3.5-flash-lite` there.

**Your own loop.** Keep the whole turn. Do not build a new one from the name and the arguments:

```python
answer = client.models.generate_content(
    model=MODEL, contents=history, config=config)
turn = answer.candidates[0].content
history.append(turn)                 # the whole turn, as it came

results = [run(p.function_call) for p in turn.parts if p.function_call]
history.append(types.Content(role="user", parts=results))
```

With the `openai` package and Google's address:

```python
answer = client.chat.completions.create(
    model=MODEL, messages=messages, tools=tools)
message = answer.choices[0].message
messages.append(message)             # not a new dict with id and name only
```

The same with streaming, several calls at once, calls that another model made, and a box that checks your request, your packages or your n8n workflow: [the whole page](https://just-api.ai/gemini-missing-thought-signature).

## Google Cloud: Publisher model was not found

Two causes, one text:

1. **Gemini 2.5 is closed for your project.** Since 20 October 2026 that is so for new projects, and for those that did not call the model between 22 July and 20 October. The others can go on until 28 January 2027 with 2.5 Flash-Lite and until 31 March 2027 with 2.5 Flash and 2.5 Pro. Google wrote these dates to its customers ([quoted here](https://github.com/dimagi/open-chat-studio/issues/4509)), its public list has only the 20 October.
2. **The new model is not in your location.** No text model after 2.5 is served in `us-central1`. `gemini-3.8-flash` and `gemini-3.5-flash-lite` are in `global`, `us`, `eu` and very few regions ([Google's table](https://docs.cloud.google.com/gemini/platform/resources/locations)).

```python
client = genai.Client(vertexai=True, project="…",
                      location="global")   # or "us", "eu"
```

LiteLLM, Pydantic AI and LangChain's `ChatVertexAI` ask `us-central1` when you name no location. The google-genai packages ask `global`. If you build the address yourself: for `global` it is `https://aiplatform.googleapis.com`, and a host that starts with `global-` does not exist.

[Which model is served where, and a box that reads the error](https://just-api.ai/gemini-2-5-flash-no-longer-available#cloud).

## It runs. Is the answer still right?

A different model reads your prompt now and chooses your tools. It gives no error when it chooses badly. Which files in your project name an old model? This command calls no model and sends nothing:

```
npm install -g https://just-api.ai/just-api.tgz
just-api models
```

For an agent with tools there is [a test of what it does](https://just-api.ai/agent-regression-test), after each change of its model, prompt or tools.

## How we know

We have no key for Gemini. The rules and the names are from [Google's documentation](https://aistudio.google.com/docs/thought-signatures), read on 31 December 2026, the words of the errors from public reports. We found the releases by running each library against a server of our own that follows those rules. [jambonz](https://github.com/jambonz/llm/issues/43) measured the change at Google itself. Something is wrong? hello@just-api.ai. We are not connected with Google.
