# Errors of the Claude API: 65 messages, what causes them and what to change

Search this page for a few words of your message. Numbers, names and field positions differ in yours. [This box](https://just-api.ai/claude-api-error-400) finds the error in a whole log. It runs in your browser, and we do not receive what you paste.

## You just moved to Opus 5.6 or Sonnet 5.6?

- **An answer with `"stop_reason": "schema_enforcement_failed"`** and status 200. The answer did not fit your schema. Throw it away, run none of its tool calls, and send the request again. [Which libraries notice it](https://just-api.ai/claude-schema-enforcement-failed)
- **`tool_choice` with `any` or `tool`** gives a 400. With `auto` the model may leave the tool out, and one sentence in the prompt repairs that. [We measured it](https://just-api.ai/claude-forced-tool-choice)
- **`temperature`, `top_p` and `top_k`** give a 400 unless they hold the default. [What to take out in each library](https://just-api.ai/claude-temperature-deprecated)
- **Claude Sonnet 4.5** has been off since 30 November 2026, and Opus 4.5 goes on 22 January 2027. [All names and dates](https://just-api.ai/claude-model-not-found)

## Conversation

| Message | Why, and what to do |
| --- | --- |
| `` `tool_use` ids were found without `tool_result` blocks immediately after `` | Claude asked for a tool, and the next message does not hold its result. It happens when a run is stopped, a tool crashes or the history is shortened. **Put a user message with a `tool_result` for every named id right behind the call, or take the call out.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `` unexpected `tool_use_id` found in `tool_result` blocks `` | A result answers a call that is not in the message before it. Usually the history was cut between the call and its result. **Cut a history in front of a call, never between a call and its result. Take the result without a call out.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `` `tool_use` ids must be unique `` | The same call is in the history twice, for example because a message was stored twice. **Keep one copy of the message. If two different calls share an id, give one of them a new id, and its result too.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `each tool_use must have a single result` | There are two results for one call. **Keep one `tool_result` per call.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `messages.1.content.0.tool_use.input: Input should be an object` | The `input` of a call in the history is a list, a text, `null` or missing. It mostly happens with a tool that has no parameters. PHP does it by itself: `json_decode($body, true)` and back turns the empty `{}` into `[]`. Until summer 2026 the message ended in “Input should be a valid dictionary”. **Send an object, and `{}` when the tool has no parameters. PHP: `$block["input"] = (object) $block["input"];`. Python, when you hold the arguments as text: `json.loads(text or "{}")`.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `` `web_search` tool use was found without a corresponding `web_search_tool_result` block `` | A tool that runs at Anthropic is in the history without its result, because only a part of the answer was stored. **Store the whole `content` list of an answer and send it back as it came.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `This model does not support assistant message prefill. The conversation must end with a user message.` | The last message is from the assistant. Models after Claude 4.5 do not continue an answer that you began. If you began none, your code lost the last user message: the prompt was empty, a correction was sent with the role `system` and a library moved it to the top, a step limit added its text as the assistant, or two requests ran at once and the other answer was saved last. **End with a user message. Send corrections, limits and results of your own actions as the user. To go on after a break, add a user message such as “Continue”. If the last message only began an answer, take it out: for JSON use `output_config.format`, for a fixed beginning say so in the prompt.** [More](https://just-api.ai/claude-request-converter) |
| `final assistant content cannot end with trailing whitespace` | The last message is from the assistant and ends with a space or a line break. **Trim the text. Models after Claude 4.5 refuse such a last message anyway, so it is better to take it out.** [More](https://just-api.ai/claude-request-converter) |
| `text content blocks must be non-empty` | There is a text block without text in the request. Often it is an answer that came back empty and was stored. **Leave empty text blocks out before you send. To find out why the answer was empty, see the page.** [The page](https://just-api.ai/claude-empty-response) |
| `all messages must have non-empty content except for the optional final assistant message` | A message has no content. Often it is an answer that came back empty and was stored. **Leave the empty message out. To find out why the answer was empty, see the page.** [The page](https://just-api.ai/claude-empty-response) |
| `messages: at least one message is required` | The list of messages is empty, for example because the whole prompt went into `system` or a history limit removed everything. **Send at least one user message.** |
| `messages: first message must use the "user" role` | The conversation does not begin with the user, usually because the start of the history was cut off. **Begin with a user message. When you shorten a history, cut in front of a user message that is not a tool result.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `messages: Unexpected role "system"` | A system message stands in the list of messages, as the OpenAI API has it. **Put the system prompt into the field `system` at the top of the request. Newer models also take a system message later in the conversation, but only behind a user message.** |
| `messages: Unexpected role "tool"` | The request is in the format of the OpenAI API. **Send the result as a user message with a block `{"type": "tool_result", "tool_use_id": …, "content": …}`.** |

## Thinking

| Message | Why, and what to do |
| --- | --- |
| `The block is bound to a different conversation.` | Something in front of a thinking block is not what it was when Claude wrote it: the system prompt, a tool, or an earlier message. **Only add to a conversation, never change what is there. The page compares two requests and shows what changed.** [The page](https://just-api.ai/claude-thinking-block-error) |
| `` `thinking` or `redacted_thinking` blocks in the latest assistant message cannot be modified `` | A thinking block of the last answer came back changed, shortened or without its signature. **Send the whole `content` list back as it came, empty thinking blocks too.** [More](https://just-api.ai/claude-thinking-block-error) |
| `` Expected `thinking` or `redacted_thinking`, but found `tool_use` `` | Thinking is on, and the last answer with a tool call came back without its thinking block. **Send the thinking block back in front of the call, as it came.** [More](https://just-api.ai/claude-thinking-block-error) |
| `` Invalid `signature` in `thinking` block `` | The signature of a thinking block is missing, was changed, or does not belong to this account or conversation. **Send thinking blocks back as they came. If they come from somewhere else, take them out of the older answers.** [More](https://just-api.ai/claude-thinking-block-error) |
| `'ThinkingBlock' object has no attribute 'text'` | This one comes from your own code, not from the API. It reads `content[0].text`, and Claude thought first, so the first block is a `thinking` block. **Take the blocks whose `type` is `text`. The page corrects your code.** [The page](https://just-api.ai/claude-content-0-text) |

## Settings

| Message | Why, and what to do |
| --- | --- |
| `` `temperature` may only be set to 1 when thinking is enabled or in adaptive mode `` | The request switches thinking on. Then every model wants temperature 1, `top_p` from 0.95 and no `top_k`. On the models from Claude 4.7 on, switching thinking off does not help. **Take `temperature`, `top_p` and `top_k` out.** [More](https://just-api.ai/claude-temperature-deprecated) |
| `` `temperature` and `top_p` cannot both be specified for this model `` | Claude 4.5 and later take one of the two. **Take `top_p` out. Models from Claude 4.7 on take neither, only the default.** [More](https://just-api.ai/claude-temperature-deprecated) |
| `` `temperature` is deprecated for this model. `` | Models from Claude 4.7 on only take the default. API version 2026-10-21 and the Python package from 1.0 take none at all. **Take `temperature`, `top_p` and `top_k` out. The page shows what gives steady answers instead.** [The page](https://just-api.ai/claude-temperature-deprecated) |
| `"thinking.type.enabled" is not supported for this model` | Newer models set the amount of thinking themselves. A fixed budget is gone. **Send `"thinking": {"type": "adaptive"}` or nothing, and set the amount with `output_config.effort`.** [More](https://just-api.ai/claude-request-converter) |
| `adaptive thinking is not supported on this model` | Models before Claude 4.6 do not know adaptive thinking. **Send `"thinking": {"type": "enabled", "budget_tokens": 4000}` with a larger `max_tokens`, or change to a newer model.** [More](https://just-api.ai/claude-request-converter) |
| `thinking.type: "disabled" is not supported for this model` | Opus 5.5, Opus 5.6, Sonnet 5.6 and Fable always think. Haiku 5.5 and Opus 5 can switch it off, but only up to effort `high`. **Take `thinking` out and set `output_config.effort` to `low`. Sonnet 5.5 takes `{"type": "between_tools"}`.** [More](https://just-api.ai/claude-request-converter) |
| `` `max_tokens` must be greater than `thinking.budget_tokens` `` | The budget for thinking counts towards `max_tokens`. **Set `max_tokens` to the budget plus the longest answer you expect.** [More](https://just-api.ai/claude-empty-response) |
| `tool_choice: type "tool" and "any" are not supported for this model.` | Models that always think cannot be forced to a tool. Older ones cannot while thinking is on. **Use `"tool_choice": {"type": "auto"}` and name the tool in the prompt.** [More](https://just-api.ai/claude-forced-tool-choice) |
| `This model does not support the effort parameter.` | Haiku 4.5 and Sonnet 4.5 and older models have no effort. **Take `output_config.effort` out, or change to a newer model.** [More](https://just-api.ai/claude-request-converter) |
| `max_tokens: 200000 > 128000, which is the maximum allowed number of output tokens` | `max_tokens` is higher than this model can write. **Set it to the number that the message gives, or lower.** |
| `max_tokens: Field required` | The Claude API needs a limit in every request. **Set `max_tokens` to 16000. You pay only for what the model writes.** [More](https://just-api.ai/claude-empty-response) |
| `Claude Code 2.1.0 does not support this model` | The program is older than the model. **Run `claude update`.** |
| `model: claude-3-5-sonnet-20241022` | The API does not know the model. Either Anthropic has switched it off, or the name is wrong. **Change to a model that is still there. The page lists what else changes with it.** [The page](https://just-api.ai/claude-model-not-found) |

## Python package

| Message | Why, and what to do |
| --- | --- |
| `Cannot instantiate typing.Union` | This one comes from the Python package `anthropic` 2.0 or later, not from the API. `MessageParam(…)` is no class any more, only a type for hints. Often the line is in a library. **Write the message as a dict: `{"role": "user", "content": "…"}`. If the line is in a library, update it, or install `anthropic<2` until it is repaired.** [More](https://just-api.ai/anthropic-python-upgrade-errors) |
| `` Invalid `http_client` argument; `httpx.Client` is from the `httpx` package, but this SDK uses `httpx2` `` | This one comes from the Python package, not from the API. `anthropic` from 1.0 and `openai` from 3.0 use `httpx2` in place of `httpx`, and an object of the old package was handed over. **Take the client, timeout or transport from `httpx2`: the names are the same. If the line is in a library, update it, or install `anthropic<1` until it is repaired. Mocks for `httpx` such as respx may no longer catch the requests.** [More](https://just-api.ai/anthropic-python-upgrade-errors) |
| `'Anthropic' object has no attribute 'completions'` | The Python package `anthropic` dropped the old completions interface with 1.0. **Use `client.messages.create` with a list of messages. `HUMAN_PROMPT` and `AI_PROMPT` are not needed there.** [More](https://just-api.ai/anthropic-python-upgrade-errors) |

## Tools and schemas

| Message | Why, and what to do |
| --- | --- |
| `input_schema does not support oneOf, allOf, or anyOf at the top level` | The input of a tool must be one object. This tool offers a choice at the top. **Move the choice into the description. The page corrects a pasted tool list.** [The page](https://just-api.ai/claude-tool-schema-errors) |
| `JSON schema is invalid. It must match JSON Schema draft 2020-12` | The schema of a tool holds something that the standard does not allow, for example `"required": true` on a field. **The page finds the place in a pasted tool list and corrects it.** [The page](https://just-api.ai/claude-tool-schema-errors) |
| `tools.0.custom.name: String should match pattern '^[a-zA-Z0-9_-]{1,128}$'` | A tool name holds a dot, a space, a slash or another character that the API does not take, or it is too long. **Use letters, digits, `_` and `-`, at most 128 in all.** [More](https://just-api.ai/claude-tool-schema-errors) |
| `Property keys should match pattern '^[a-zA-Z0-9_.-]{1,64}$'` | The name of a field holds a character that the API does not take, such as `$` or `@`, or it is too long. **Rename the field for Claude and change it back before you call the tool.** [More](https://just-api.ai/claude-tool-schema-errors) |
| `tools: Tool names must be unique.` | Two tools have the same name, often from two MCP servers. **Put the name of the server in front of the tool name.** [More](https://just-api.ai/claude-tool-schema-errors) |
| `tools.0.custom.input_schema.type: Field required` | A tool has no schema, or a schema without `"type": "object"`. **Send at least `{"type": "object", "properties": {}}`.** [More](https://just-api.ai/claude-tool-schema-errors) |
| `tools.0: Input tag 'function' found using 'type' does not match any of the expected tags` | The tool is in the format of the OpenAI API. **Send `{"name": …, "description": …, "input_schema": …}` without the layer `function`. `parameters` becomes `input_schema`.** [More](https://just-api.ai/claude-tool-schema-errors) |
| `Tool reference 'get_weather' not found in available tools` | The history holds the result of a tool search, and the tool it names is no longer in the request. **Send all tools that a search found earlier in the conversation again.** |
| `tool_use.id: String should match pattern '^[a-zA-Z0-9_-]+$'` | The id of a tool call is missing or comes from another provider, with a character that Claude does not take. **Replace the other characters with `_`, in the call and in its result alike.** [More](https://just-api.ai/claude-tool-use-without-tool-result) |
| `The compiled grammar is too large, which would cause performance issues` | The output schema and the strict tools together hold too many fields for one request. On Claude 5.5 and earlier there is room for about 72 plain fields, and a list or a choice of types takes more than one. Strict tools with much text, or with a pattern that ends in .+$, reach a limit sooner. Sonnet 5.6 and Opus 5.6 take almost 500. **The page counts what takes the room and divides the schema. Or use an ordinary tool without `strict`, or Sonnet 5.6.** [The page](https://just-api.ai/claude-compiled-grammar-too-large) |
| `Schemas contains too many optional parameters` | Claude 5.5 and earlier take 20 strict tools, 24 optional fields and 16 fields with a choice of types in one request. CrewAI and LiveKit Agents make every tool strict without asking. **Take `strict` off. An ordinary tool has none of these limits. The page shows how in CrewAI and LiveKit, and which tools can stay strict.** [The page](https://just-api.ai/claude-too-many-strict-tools) |
| `the response could not be completed to match the schema.` | Amazon Bedrock says this with a 400 when the answer of Opus 5.6 or Sonnet 5.6 did not fit your schema. Your request is not broken. On the Claude API the same case has status 200 and `stop_reason: "schema_enforcement_failed"`. **Send the same request again, and stop after a few tries.** [More](https://just-api.ai/claude-schema-enforcement-failed) |
| `output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false` | Structured outputs take only a part of JSON Schema. **The page corrects a pasted schema and moves what is not supported into the description.** [The page](https://just-api.ai/claude-structured-output-errors) |

## Images and files

| Message | Why, and what to do |
| --- | --- |
| `At least one of the image dimensions exceed max allowed size for many-image requests` | With more than 20 images in a request, a lower limit holds for each of them. Images from earlier turns and in tool results count too. **Make each side 3,000 pixels or less, or take old images out.** |
| `At least one of the image dimensions exceed max allowed size: 8000 pixels` | An image is wider or higher than 8,000 pixels. **Make it smaller before you send it. Claude works with 2,576 pixels on the long side at most, so 2,576 is enough.** |
| `image exceeds 10 MB maximum` | The image is too large as base64 text, which is a third longer than the file. The limit is 10 MB, on Amazon Bedrock 5 MB. **Save it as JPEG or make it smaller.** |
| `The image was specified using the image/webp media type, but the image appears to be a image/png image` | The declared type does not fit the file. **Read the type from the first bytes of the file, not from its name.** |
| `Could not process image` | The API cannot read the image. The file is damaged, empty, cut off or in another format. **Open the same bytes on your side first. Send PNG, JPEG, GIF or WebP. If the image is in the history, every later request fails too, so take it out.** |
| `The PDF specified was not valid` | The file is not a PDF, has a password or has too many pages. The limit is 600 pages, or 100 with a context window under one million tokens. **Check that the file begins with `%PDF`, take the password off, or split it.** |

## Cache

| Message | Why, and what to do |
| --- | --- |
| `a ttl='1h' cache_control block must not come after a ttl='5m' cache_control block` | Cache marks for one hour must stand in front of those for five minutes. The order is tools, system, messages. **Give the earlier marks one hour as well, or use the same time everywhere.** [More](https://just-api.ai/claude-cache-miss) |
| `A maximum of 4 blocks with cache_control may be provided. Found 5.` | There are more than four cache marks. Often a library adds its own to yours. **Keep one behind the tools, one behind the system prompt and one at the end of the conversation.** |

## Size, money and the rest

| Message | Why, and what to do |
| --- | --- |
| `prompt is too long: 1000500 tokens > 1000000 maximum` | The request is longer than the context window of the model. **Let the API clear old tool results: `context_management` with `clear_tool_uses_20250919` and the beta header `context-management-2025-06-27`. Shortening the history yourself can cause the next 400. The page shows the setting in nine libraries.** [The page](https://just-api.ai/claude-prompt-is-too-long) |
| `` input length and `max_tokens` exceed context limit `` | On models before Claude 4.5 the prompt and `max_tokens` together must fit into the context window. **Lower `max_tokens` or shorten the history.** [More](https://just-api.ai/claude-prompt-is-too-long) |
| `Your credit balance is too low to access the Anthropic API.` | The organization of this API key has no credit that this request may use. A Claude subscription does not count for the API, and the monthly API credits of a Max, Ultra or Team plan do not cover Claude Code. **Add credit in the Console under Billing. If you have a subscription and use Claude Code, take `ANTHROPIC_API_KEY` out of the environment. Do not send it again: a job should stop here and tell somebody.** [More](https://just-api.ai/claude-credit-balance-too-low) |
| `You have reached your specified API usage limits.` | You or someone in your organization set a spending limit in the Console, and it is reached. **Raise the limit in the Console, or wait until the date in the message.** [More](https://just-api.ai/claude-credit-balance-too-low) |
| `You have reached your API usage limits: your organization has crossed its monthly API usage threshold` | The monthly cap of your usage tier is reached. This one is a 429. **Ask for a higher limit in the Console, or wait until the date in the message. Sending it again does not help.** |
| `Third-party apps now draw from your extra usage, not your plan limits.` | A program other than Claude Code used your Claude subscription. Such programs are paid from the extra usage of your account. **Add extra usage in the settings of claude.ai, or give the program an API key.** |
| `The request body is not valid JSON: invalid high surrogate in string` | An emoji was cut in half when a text was shortened. Half an emoji is not valid. **In JavaScript cut with `[...text].slice(0, n).join("")` instead of `text.slice(0, n)`. `text.toWellFormed()` repairs a text that is already cut.** |
| `metadata.name: Extra inputs are not permitted` | The API does not know this field at this place. It is misspelled, stands on the wrong level, or needs a beta header. **Take the field out, or send the header that the documentation names for it.** [More](https://just-api.ai/claude-request-converter) |
| `overloaded_error, rate_limit_error` | This is not a fault in your request. The API is busy, or your organization sends more than its limit. **Wait and send it again. The Anthropic libraries do that twice by themselves.** |

## Repair a request

[Paste it here](https://just-api.ai/claude-request-converter) and get it back for Opus 5.6, Sonnet 5.6 or Haiku 5.5. This runs in your browser too.

Names of models that are switched off, in a whole project. The command calls no model and sends nothing:

```
npm install -g https://just-api.ai/just-api.tgz
just-api models
```

An agent that gives no error can still do the wrong thing after a change of model, prompt or tools. For that there is [a test](https://just-api.ai/agent-regression-test).

The wordings are from 2,002 public GitHub issues, the causes from [Anthropic's documentation](https://platform.claude.com/docs/en/api/errors), read on 27 December 2026. Something is wrong or missing? hello@just-api.ai. We are not connected with Anthropic.
