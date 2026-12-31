# Gemini errors since another model answers for `gemini-2.5-flash` and `gemini-2.5-pro`

Since 1 December 2026 the Gemini API passes the old names on: `gemini-3.5-flash-lite` answers for `gemini-2.5-flash`, and `gemini-3.8-flash` for `gemini-2.5-pro` ([Google's list](https://aistudio.google.com/docs/deprecations)). There is no error for that. But the new models want things that 2.5 did not, so code that nobody touched can stop. This is about keys from Google AI Studio. Google Cloud has [dates of its own](https://just-api.ai/gemini-2-5-flash-no-longer-available).

| Error | When | What to do |
| --- | --- | --- |
| `Function call is missing a thought_signature in functionCall parts.` | 400 on the first request after a tool call | Send the model's turn back exactly as it came, or update the library. Both are below |
| `This model models/gemini-2.5-flash is no longer available to new users.` | 404 for a key that never used Gemini 2.5. The same code works for a colleague | [The new name and the settings that change with it](https://just-api.ai/gemini-2-5-flash-no-longer-available) |
| `Requests ending with a model turn are not supported.` | 400 when you start the answer yourself, for example with `{` to get JSON | End with a user turn, and use a response schema |
| `Thinking budget does not map to any valid thinking level.` | 400 for some values of `thinking_budget`, for example 0 | `thinking_level`. 3.5 Flash-Lite takes `minimal`, 3.8 Flash starts at `low` |
| `Malformed_Function_Call` | The prompt asks for XML or YAML text before each tool call | Give the model a tool for its notes |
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

## It runs. Is the answer still right?

A different model reads your prompt now and chooses your tools. It gives no error when it chooses badly. Which files in your project name an old model? This command calls no model and sends nothing:

```
npm install -g https://just-api.ai/just-api.tgz
just-api models
```

For an agent with tools there is [a test of what it does](https://just-api.ai/agent-regression-test), after each change of its model, prompt or tools.

## How we know

We have no key for Gemini. The rules and the names are from [Google's documentation](https://aistudio.google.com/docs/thought-signatures), read on 31 December 2026, the words of the errors from public reports. We found the releases by running each library against a server of our own that follows those rules. [jambonz](https://github.com/jambonz/llm/issues/43) measured the change at Google itself. Something is wrong? hello@just-api.ai. We are not connected with Google.
