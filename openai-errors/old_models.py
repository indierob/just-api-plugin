"""One function that gives an old OpenAI request a model that still answers, and takes out what that model refuses.

    from old_models import current_model
    client.chat.completions.create(**current_model(request))

It changes only requests for a model on the lists below, and never the dictionary that you give it. The same function in JavaScript:
https://just-api.ai/data/openai/old-models.mjs. From https://just-api.ai/gpt-4o-gpt-4-1-shutdown#platform. Free to use and to change.
Dates and replacements: https://developers.openai.com/api/docs/deprecations, read on 28 December 2026. Python 3.8 or later, nothing to install.
An openai package older than reasoning_effort raises TypeError: update it, or pass the new names in extra_body.
"""
import re

# Models that did not reason. OpenAI recommends gpt-6-luna for GPT-4o and GPT-4.1.
QUICK = re.compile(r"(gpt-3\.5-turbo|gpt-4|gpt-4-turbo|gpt-4o|gpt-4o-mini|chatgpt-4o-latest|gpt-4\.1|gpt-4\.1-mini|gpt-4\.1-nano)(-\d{4}(-\d{2}-\d{2})?|-preview|-\d{4}-preview)?", re.ASCII)
# Models that reason, with OpenAI's replacement. gpt-5.1 and gpt-5.4-nano end on 1 April 2027.
THINKS = {"gpt-5": "gpt-6.2-sol", "gpt-5.1": "gpt-6.2-sol", "o3": "gpt-6.2-sol", "o1": "gpt-5.6-sol", "o3-mini": "gpt-5.6-sol", "o4-mini": "gpt-5.6-terra",
          "gpt-5-mini": "gpt-6.1-terra", "gpt-5-nano": "gpt-6-luna", "gpt-5.4-nano": "gpt-6-luna"}


def current_model(request, default=None):
    """default: your own model for requests that name none."""
    b = dict(request)
    if not b.get("model") and default:
        b["model"] = default
    name = str(b.get("model") or "")
    base = re.sub(r"-\d{4}-\d{2}-\d{2}$", "", name)
    quick = bool(QUICK.fullmatch(name))
    if not quick and base not in THINKS:
        return b
    chat, tools = "messages" in b, bool(b.get("tools") or b.get("functions"))

    # Of the replacements, only gpt-6-luna takes tools in Chat Completions, and only when it does not reason.
    plain = quick or (chat and tools)
    b["model"] = "gpt-6-luna" if plain else THINKS[base]
    effort = "none" if plain else b.get("reasoning_effort") if chat else (b.get("reasoning") or {}).get("effort")
    if effort == "minimal" or (effort == "none" and b["model"] != "gpt-6-luna"):
        effort = "low"  # gpt-6.2-sol has no "none", and these models reasoned before
    if effort and chat:
        b["reasoning_effort"] = effort
    elif effort:
        b["reasoning"] = {**(b.get("reasoning") or {}), "effort": effort}

    # What the new models refuse.
    if effort != "none":
        for key in ("temperature", "top_p", "logprobs", "top_logprobs"):
            b.pop(key, None)
    for key in ("presence_penalty", "frequency_penalty"):
        b.pop(key, None)
    if chat:
        if "max_tokens" in b:
            limit = b.pop("max_tokens")
            if b.get("max_completion_tokens") is None:
                b["max_completion_tokens"] = limit
        if b.get("n") == 1:
            del b["n"]
        b.pop("stop", None)
    if "prompt_cache_retention" in b:
        del b["prompt_cache_retention"]
        b["prompt_cache_options"] = {**(b.get("prompt_cache_options") or {}), "ttl": "30m"}
    return b
