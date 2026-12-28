---
name: noca-model
description: Connect NOCA Native v0.0.2 to an OpenAI-compatible Chat Completions server with vision and tool calls. Protect the key, check both aliases and distinguish Responses.
---

# NOCA Native's model

Work on the machine confirmed in `noca-install`, with the same account, not on the desktop. For a diagnosis start no service, change no route and send no request. Before a change: `noca version`, `noca router status`, `noca router provider list`, `noca router route list`. Agree on the effect on **all** sandboxes that use the aliases. Note the earlier assignments without confidential data. Don't overwrite someone else's configuration.

## Protocol

- The [managed configuration](https://github.com/NVIDIA/NOCA/blob/v0.0.2/internal/sandboxpkg/assets/config.toml) uses `noca/planning` for planning and assessment and `noca/general` for execution and vision. [Native](https://github.com/NVIDIA/NOCA/blob/v0.0.2/agent/src/noca_agent/executor.py) uses Chat Completions by default. Both aliases can point to the same model. Leave the parser off unless it has been set up.
- [Codex](https://github.com/NVIDIA/NOCA/blob/v0.0.2/3p_agents/codex/app/codex_runner.py) requires `wire_api="responses"`; its [proxy](https://github.com/NVIDIA/NOCA/blob/v0.0.2/3p_agents/codex/app/model_proxy.py) accepts only POST Responses and compact. `chat` is a route's capability, not a protocol converter. Don't use a ChatGPT sign-in or license as an API key. For a server with Chat Completions only, choose **Native**.
- Choose a server that accepts images and tool calls over OpenAI-compatible Chat Completions. Ask its operator for the exact model ID and origin. For example, for `http://model.example.internal:8000/v1` the [router](https://github.com/NVIDIA/NOCA/blob/v0.0.2/internal/router/translator_openai.go) needs `http://model.example.internal:8000`, **without `/v1` and without a final slash**. It adds the path. HTTP sends data in the clear. Prefer verified HTTPS or a private tunnel from this machine to the model server (example: `http://127.0.0.1:18000`). Check the destination and lifetime of the tunnel. Don't expose the router or give the sandbox direct access to the server.

## Key and provider

Use a credential approved for this provider. Don't put it into commands, tools, logs, project files or the sandbox. Confirm the authorized origin `ORIGIN` and the model's name with whoever runs the server. Replace `my-model` (provider), `your-model-id` (served model) and `MODEL_API_KEY` (environment variable name) in the examples below. For a new configuration, with consent, work in Bash and stop at the first error.

**Ubuntu, preferred.** Require `noca credentials doctor` → `ready`. In a private, unrecorded terminal the person passes the new key from their secret manager to the standard input of `noca credentials put --family provider --resource my-model`. Never type the key as a command, and don't use `credentials read`. Keep only the JSON's `reference` field in the variable `REF`. Every `put` makes a new generation. Use the reference, not the value:

```bash
noca router provider create --name my-model --type local \
  --base-url "${ORIGIN:?set the authorized origin}" --api-key-ref "${REF:?missing reference}"
```

**Alternative, also on macOS.** Have the secret manager put `MODEL_API_KEY` into the process that creates the provider and starts the router. Don't export it to all of Pi's sessions. Use this **instead of** `--api-key-ref`, not with it:

```bash
noca router provider create --name my-model --type local \
  --base-url "${ORIGIN:?set the authorized origin}" --api-key-env MODEL_API_KEY --from-existing
```

`--from-existing` only checks that the variable exists, and the provider's `--api-key-stdin` doesn't store the key. The router process must inherit it at every restart as well. To change an existing provider use `noca router provider update my-model` with the options that apply (without `--from-existing`), and check where the credential comes from before and after.

## Routes and tests

Only for aliases that **don't exist** yet:

```bash
noca router route add --alias noca/planning --provider my-model --model your-model-id --timeout 180
noca router route add --alias noca/general --provider my-model --model your-model-id --timeout 180
```

For an existing, confirmed alias use `update` in place of `add --alias` and give `--capability chat`. Run `noca router route list`. Check the expected listener `127.0.0.1:8090`. If it is stopped, run `noca router start` with consent. Check `noca router status`, the routes and the credentials in effect. Don't restart a shared router outside an agreed window. A process that is already running gets no new environment variables.

1. Only with consent to two inferences, run `python3 smoke.py --run` from **this skill's** folder, on this machine. It needs Python 3 and reads no key. It sends a different made-up PNG per alias to `/v1/chat/completions` on the local router and requires a structured `tool_calls` with the right color; the function is never run. Require two `OK`. If it fails, stop and check the route, 401 or 403, the served model, the timeout, the multimodal template, `tool_choice` and the call parser. Input guardrails can refuse blocks that aren't text: check the policies, don't switch them off by yourself.
   - To narrow it down, with consent: `python3 smoke.py --run --text-only` tests function calling with text alone. For **Codex**, `python3 smoke.py --run --responses` tests streaming Responses with a function call on `noca/general`; add `--text-only` to leave out the image. If the server says that the vision encoder is missing, enable it in the model server's configuration and repeat the test with an image. Don't change the aliases for that error. A protocol test doesn't replace a real task.
2. After `noca-target` and the link in `noca-manage`, check `noca sandbox config view "$SB"` for Native. Leave `http://host.openshell.internal:8090/v1` in the sandbox. `noca router probe "$SB"` can start the router and reconcile policy and URL: it needs consent, and its pong does **not** prove inference.
3. Test a screenshot of a throwaway desktop with a marker only the operator knows, and a task that only looks. Check actions and conclusion before you allow clicks. [Compatibility](https://github.com/NVIDIA/NOCA/blob/v0.0.2/agent/src/noca_agent/compatibility.py) depends on the exact name: check which coordinate range and actions NOCA expects for your model. Managed compatibility overrides change no API, endpoint, secret or route.

To go back, confirm that nothing is running, apply the noted assignments again and check the state. Don't remove shared providers, references or aliases without a separate confirmation.
