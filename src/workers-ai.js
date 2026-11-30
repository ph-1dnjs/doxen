// Workers AI models answer with different shapes: { response }, Chat Completions
// ({ choices }) or Responses API ({ output }). Reasoning text is never an answer.
const partsText = (content) => typeof content === "string" ? content
  : Array.isArray(content) ? content.filter((part) => part && (part.type === undefined || part.type === "text" || part.type === "output_text")).map((part) => typeof part === "string" ? part : part.text || "").join("") : "";

export function readAiResult(result) {
  const value = result?.result && typeof result.result === "object" ? result.result : result;
  const choice = value?.choices?.[0];
  let text = typeof value === "string" ? value
    : typeof value?.response === "string" ? value.response
      : value?.response && typeof value.response === "object" ? JSON.stringify(value.response) : "";
  if (!text) text = partsText(choice?.message?.content) || (typeof choice?.text === "string" ? choice.text : "");
  if (!text && typeof value?.output_text === "string") text = value.output_text;
  if (!text && Array.isArray(value?.output))
    text = value.output.filter((item) => item?.type === "message").map((item) => partsText(item.content)).join("");
  text = text.replace(/^[\s\S]*<\|channel\|>final<\|message\|>/, "").replace(/<\|(?:return|end)\|>\s*$/, "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  return { text, finish: choice?.finish_reason || value?.incomplete_details?.reason || value?.status || "",
    shape: value && typeof value === "object" ? Object.keys(value).slice(0, 12).join(",") : typeof value };
}

const model = "@cf/openai/gpt-oss-20b";
export const isQuotaError = (error) => Number(error?.code) === 3036 || /\b3036\b/.test(String(error?.message || ""));

// max_tokens also covers the reasoning of this model, so it must leave room for
// the answer itself. An empty result is retried once.
export async function runAi(ai, messages, options, onEmpty, signal) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const result = readAiResult(await ai.run(model, { messages, ...options }, { signal }));
    signal?.throwIfAborted();
    if (result.text || attempt) return result;
    onEmpty?.(result);
  }
}
