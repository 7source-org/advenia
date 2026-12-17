# 0011. Route assistant inference through one AI SDK gateway

## Context

The operator chooses inference destinations, spending limits and trust boundaries. A provider name alone cannot
establish locality. A conversation model may lack speech or tool support.

## Decision

Store the bounded set of up to 32 named model profiles and routing in a versioned Instance singleton. One PATCH
changes one profile, routing or check. Unreferenced profiles are drafts. The same ETag covers routing and probe
results, so an in-flight probe cannot approve a changed model. Keep only a tombstone on removal. Encrypt keys with
AES-256-GCM using a random nonce and a domain-separated key derived from the deployment secret. Changing provider
or base URL drops the old credential. Read contracts expose only setup state. Submit credentials over the API to
avoid development Server Action logging.

The assistant gateway selects explicitly routed and verified models, filters by the deployment's exact local URL
allowlist and checks the settings version again before dispatch and retries. Keep local endpoints isolated from
external inference at the network level. Trusting an endpoint includes trusting how it routes its own traffic.
Use the AI SDK with native OpenAI, Google and Anthropic providers and OpenAI's chat protocol for compatible servers
and Ollama. The adapter supplies a bounded, DNS-checked transport, no redirects, one deadline and idempotency key,
and at most two retries. Providers may ignore idempotency keys. Concurrency pools and 32 waiting slots per class
are per server process. Size them for the replica count.

Explicit checks are synchronous so the operator receives a versioned result immediately. They send a synthetic
greeting, an inert ping schema, or eSpeak's synthetic “Hello” encoded with FFmpeg in five containers. No recurring
inference jobs. Postgres service tests replace only the SDK adapter's invoke function. Adapter tests exercise the
SDK against a fake transport and browser tests use a loopback server.

## Consequences

A missing capability stays unavailable until manually checked. Token and cost reporting are optional. No SDK
responses, request payloads, model aliases, endpoint URLs or credentials belong in logs. Back up the deployment
secret separately from the database. Rotating it requires entering and verifying provider keys again.
