# Spyro Sandbox API

Spyro Sandbox is a local development endpoint for chatbots and AI features in a
project being built on the same computer. It sends plain-text conversations to
the model currently selected in Spyro and returns only model text. It does not
run Spyro's tools, read project files, or perform agent actions.

## Create and use a key

Open **Settings → API Settings → Spyro Sandbox API**, create a labeled key, and
copy it when Spyro displays it. Spyro stores a SHA-256 hash of the random key,
not the original secret. Use the API playground to test a prompt, or send a
request to the local endpoint:

```text
POST http://127.0.0.1:<Spyro-port>/api/sandbox/chat
Authorization: Bearer spyro_sbx_<secret>
Content-Type: application/json
```

```json
{
  "instructions": "Answer questions about my website. If unsure, say so.",
  "messages": [{ "role": "user", "content": "Where can I find pricing?" }]
}
```

The response uses the familiar `choices[0].message.content` shape. Calls accept
only localhost callers and origins, allow at most 12 user/assistant messages,
and cap the combined input at 6,000 characters. Standard keys allow 20 requests
per day, with a 120-request combined daily ceiling. Spyro can assess a local
project using only its folder name, top-level names, and package metadata; an
eligible project gets 100 requests per key/day under a 500-request shared cap.
The review is optional, limited to one review per key and three total reviews a
day, and uses the configured model provider's quota. Daily limits reset at 00:00
UTC. Repeated attempts beyond the per-key daily limit automatically revoke that
key; users can also revoke any key from Settings.

## Security and limits

- This is not an internet-facing or production API. Spyro rejects remote IPs,
  non-local `Host` values, and browser origins outside localhost. Do not tunnel
  the API or place a public backend proxy in front of it.
- A sandbox key is not a provider API key. It cannot be used against OpenAI,
  Anthropic, or another provider directly. It only authorizes this local Spyro
  endpoint and calls the model configured in Spyro.
- Calls consume that provider/model's quota and may incur charges. The daily
  request limits are safeguards, not a promise of free usage.
- Keep keys out of Git, browser bundles intended for publication, shared logs,
  and screenshots. A key is displayed once; create a replacement if it is lost.
- Chatbot instructions are treated as untrusted text, and the endpoint has no
  tools. The model may still produce inaccurate text; validate responses before
  using them with customers.
