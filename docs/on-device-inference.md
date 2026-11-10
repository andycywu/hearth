# On-device inference

_Rewritten 2026-11-10. The earlier version of this page explained how to point
the agent at an OpenAI-compatible server of your own — Ollama, llama.cpp, vLLM —
with `?llm=`, `TV_AGENT_LLM` or the `__AGENT_LLM_*` globals, and how to open
CORS on each. Every one of those knobs was removed that day, so the page is
rewritten rather than left describing flags that no longer exist._

## The rule

**Hearth talks to ModelPilot and to nothing else.** Conversation, planning,
speech recognition and speech synthesis all go to the router; it chooses the
provider, it holds the providers' keys, and the box or the television holds one
ModelPilot credential. There is no flag, launch query, window global or config
key that names another model endpoint, and `hearth setup` reports a leftover
provider key in `~/.config/hearth/env` as something to delete and revoke.

What a build has without a ModelPilot key is the **offline scripted brain**: a
keyword matcher that looks like a model, carried in builds with the `offline`
feature. It is a test fixture — CI, `?demo`, emulator acceptance — not a
provider, and the status line says `scripted:offline` so nobody mistakes it for
one. On a Pi the CLI does not even fall back to it: the local skills act (volume,
mute, the television's power over CEC) and anything else is answered with the
fact that nothing is configured to answer it.

## Where an on-device model goes, then

Behind a ModelPilot. ModelPilot has a Python reference implementation that runs
on the Pi itself (`--modelpilot local`, key `MODELPILOT_LOCAL_API_KEY`,
[`modelpilot-integration.md`](modelpilot-integration.md#modelpilot-on-the-pi-itself)),
and a local ModelPilot can route to a model on the LAN or on the box — llama.cpp,
Ollama, whatever it is configured with. The agent is unchanged either way, and
so is its security posture: the only thing Hearth knows is the address and key
of a ModelPilot.

## What is still true from the old page

- A 1.5B model drives single tools and cannot chain them; the floor for goal
  mode is higher than that, and the benchmark on real MTK / NVT silicon is
  still open (`STATUS.md`, "On-device model benchmark").
- Android blocks cleartext HTTP except to loopback, and a Tizen web app can
  reach only origins listed in `config.xml`. Both now apply to the ModelPilot
  address rather than to a model server's.
- Tool calling has to be supported by whatever the router picks; ModelPilot's
  catalogue says which models can.
