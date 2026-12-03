// Thin Groq (OpenAI-compatible) client with timeout, retry with exponential
// backoff on 429/5xx, JSON mode, token streaming and usage accounting.

import axios from "axios";
import { config, llmEnabled } from "../config/env.js";
import { metrics } from "./metrics.js";

const URL = "https://api.groq.com/openai/v1/chat/completions";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const extraParams = (model) => (model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {});

const headers = () => ({ Authorization: `Bearer ${config.groqApiKey}`, "Content-Type": "application/json" });

export class LlmUnavailableError extends Error {}

export const chatJson = async ({ system, user, model = config.plannerModel, maxTokens = 600, retries = 2 }) => {
  if (!llmEnabled()) throw new LlmUnavailableError("LLM disabled or GROQ_API_KEY missing");
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await axios.post(
        URL,
        {
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature: 0,
          max_tokens: maxTokens,
          response_format: { type: "json_object" },
          ...extraParams(model),
        },
        { headers: headers(), timeout: config.llmTimeoutMs }
      );
      metrics.recordLlm({ ok: true, usage: res.data.usage });
      const content = res.data.choices?.[0]?.message?.content || "{}";
      const cleaned = content.replace(/```(json)?/g, "").trim();
      return { data: JSON.parse(cleaned), usage: res.data.usage, model };
    } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      const retryable = !status || status === 429 || status >= 500 || err instanceof SyntaxError;
      if (!retryable || attempt === retries) break;
      // Honour the provider's "try again in Xs" hint for rate limits, but never wait long.
      const hint = Number(String(err.response?.data?.error?.message || "").match(/try again in ([\d.]+)s/)?.[1]);
      const wait = status === 429 && hint ? hint * 1000 + 100 : 400 * 2 ** attempt;
      if (wait > 5000) break;
      await sleep(wait);
    }
  }
  metrics.recordLlm({ ok: false });
  const status = lastErr.response?.status;
  throw new Error(status === 429 ? "rate limited by provider" : `LLM call failed: ${status || lastErr.code || lastErr.message}`.slice(0, 120));
};

/** Streams completion tokens; calls onToken(text) for each delta. Resolves with full text. */
export const chatStream = async ({ system, user, model = config.answerModel, maxTokens = 350, onToken, signal }) => {
  if (!llmEnabled()) throw new LlmUnavailableError("LLM disabled or GROQ_API_KEY missing");
  const res = await fetch(URL, {
    method: "POST",
    headers: headers(),
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.1,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      ...extraParams(model),
    }),
  });
  if (!res.ok) {
    metrics.recordLlm({ ok: false });
    throw new Error(res.status === 429 ? "rate limited by provider" : `LLM stream failed: HTTP ${res.status}`);
  }
  const decoder = new TextDecoder();
  let buf = "";
  let full = "";
  let usage = null;
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      const l = line.trim();
      if (!l.startsWith("data:")) continue;
      const payload = l.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const j = JSON.parse(payload);
        const delta = j.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onToken?.(delta);
        }
        if (j.x_groq?.usage) usage = j.x_groq.usage;
        if (j.usage) usage = j.usage;
      } catch {
        /* partial line */
      }
    }
  }
  metrics.recordLlm({ ok: true, usage });
  return { text: full, usage };
};
