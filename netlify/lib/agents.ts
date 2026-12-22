/** AI agents that say who they are, and what each one comes for. */

export type Purpose =
  /** Someone asked an assistant a question, and it opened the page to answer. */
  | "answering someone"
  /** Building an index that an assistant searches later. */
  | "search index"
  | "training"
  | "unknown";

const AGENTS: [pattern: RegExp, name: string, purpose: Purpose][] = [
  [/ChatGPT-User/i, "ChatGPT", "answering someone"],
  [/Claude-User|Claude-Code/i, "Claude", "answering someone"],
  [/Perplexity-User/i, "Perplexity", "answering someone"],
  [/MistralAI-User/i, "Mistral", "answering someone"],
  [/OAI-SearchBot/i, "ChatGPT search", "search index"],
  [/Claude-SearchBot/i, "Claude search", "search index"],
  [/PerplexityBot/i, "Perplexity search", "search index"],
  [/DuckAssistBot/i, "DuckDuckGo", "answering someone"],
  [/GPTBot/i, "OpenAI training", "training"],
  [/ClaudeBot/i, "Anthropic training", "training"],
  [/meta-externalagent/i, "Meta training", "training"],
  [/Bytespider/i, "ByteDance training", "training"],
  [/CCBot/i, "Common Crawl", "training"],
];

export const nameAgent = (userAgent: string | null) =>
  AGENTS.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1] ?? null;

export const purposeOf = (agent: string): Purpose =>
  AGENTS.find(([, name]) => name === agent)?.[2] ?? "unknown";
