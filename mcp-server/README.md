# Just API: checks for agents

[![mcptry](https://mcptry.com/badge/ai.just-api/agent-checks)](https://mcptry.com/servers/ai.just-api/agent-checks)

The source of the MCP server at `https://just-api.ai/mcp`. It is free, needs no key and sends nothing to a model. What you paste is read in memory and not stored.

```bash
claude mcp add --transport http just-api https://just-api.ai/mcp
```

## Tools

- `find_silent_lists`: Reads an OpenAPI or Swagger document, or a list of agent tool definitions, and returns the calls that return a list without saying whether rows can be missing.
- `fix_tools_for_claude`: Takes a list of agent tool definitions and returns the ones the Claude API refuses, corrected, with a note for every change.
- `check_prompt`: Reads the instructions of an agent and returns wordings and gaps at which Claude Haiku 5.5 failed in our tests, each with the measured result and what helped.
- `small_model_results`: Returns measured results for Claude Haiku 5.5 against Claude Sonnet 5.6 and Claude Haiku 4.5 on support, booking, bookkeeping, sales and quoting tasks done through an API: how often each was right, model cost per 1,000 requests, and what went wrong when the small model failed.
- `compare_model_cost`: Calculates what the same requests cost on each Claude model at list prices, with prompt caching, batch discount and the five times higher price of Haiku 5.5 for prompts over 100,000 tokens.
- `convert_claude_request`: Takes the JSON body of a Messages API request, or the code that sends it, and returns what Claude Opus 5.6, Sonnet 5.6 or Haiku 5.5 would refuse.
- `check_claude_models`: Says for each Claude model in a text whether it still answers or is switched off, on which day, and which model to take instead.
- `check_openai_models`: Says for each OpenAI model in a text whether OpenAI has switched it off or will, on which day, and what it recommends instead.
- `fix_output_schema`: Takes a JSON schema for structured outputs (output_config.format) or a strict tool, or a request that holds them, and returns every place the Claude API refuses with a 400, such as “The compiled grammar is too large”, “additionalProperties must be explicitly set to false”, “properties maximum, minimum are not supported” or “Schema type oneOf is not supported”.
- `fix_conversation`: Takes the messages of a conversation with Claude, or the whole request, and returns every place the Claude API refuses with a 400, such as “tool_use ids were found without tool_result blocks immediately after”, “unexpected tool_use_id found in tool_result blocks”, “tool_use ids must be unique”, “The final block in an assistant message cannot be thinking” or “text content blocks must be non-empty”.
- `explain_claude_error`: Takes an error message of the Claude API (400 invalid_request_error, 404 not_found_error, or a log that holds them) and returns the cause, what to change and where.
- `compare_claude_requests`: Takes two or more Messages API requests of the same conversation and returns every change to what was sent before: why the prompt cache was not read, about what the miss cost, and which thinking blocks can fail with a 400 “bound to a different conversation”.

## On your own machine

```bash
npm install && npm start
```

It then answers at `http://127.0.0.1:8787/mcp`. The server on our site counts how often each tool is used and by which program (`api/_count.js`). The copy on your machine counts nothing.

More about the server: https://just-api.ai/check. The license is in LICENSE.
