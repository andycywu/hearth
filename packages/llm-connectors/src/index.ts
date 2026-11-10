/**
 * Two clients, and no way to point either at a provider of your own.
 *
 * `createOpenAiCompatibleClient` speaks the OpenAI chat-completions schema — which is ModelPilot's wire format, and
 * since 2026-11-10 the only remote it is ever given: the CLI, the TV hosts and the dev harness all build it from a
 * ModelPilot configuration (`@hearthkit/modelpilot`), never from a URL in a flag, a launch query or a window global.
 * `resolveLlmEndpoint` (`?llm=`, `__AGENT_LLM_*`, `TV_AGENT_LLM`) was removed with that; the host decides, and the
 * host has one answer.
 *
 * `createScriptedClient` is the offline brain: a keyword matcher that looks like a model, for tests, `?demo` on a set
 * with no network, and emulator acceptance. It is a test fixture, not a provider.
 */
export {
  createOpenAiCompatibleClient,
  StreamAccumulator,
  type OpenAiCompatibleOptions,
} from "./openai-compatible.js";
export { createScriptedClient, type ScriptedClientOptions } from "./scripted.js";
