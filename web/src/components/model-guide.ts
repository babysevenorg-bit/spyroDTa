export interface ModelUseGuide {
  label: string;
  detail: string;
}

/** Practical starting points inferred from model names; users should still compare results. */
export function modelUseGuide(provider: string, modelId: string): ModelUseGuide {
  const id = `${provider}/${modelId}`.toLowerCase();

  if (/coder|codestral|codeqwen|starcoder|deepseek-coder/.test(id)) {
    return { label: "Coding", detail: "Code changes, debugging, and project work." };
  }
  if (/nemotron.*(super|ultra)|120b|253b|550b|deepseek.*r1|qwq|reasoner/.test(id)) {
    return { label: "Deep work", detail: "Complex coding, research, and multi-step reasoning." };
  }
  if (/bolt|e4b|1\.5b|flash|haiku|mini|small/.test(id)) {
    return { label: "Quick tasks", detail: "Simple questions, summaries, and small edits; less reliable on complex work." };
  }
  if (/research|sonar|perplexity/.test(id)) {
    return { label: "Research", detail: "Research and information synthesis." };
  }
  return { label: "Everyday", detail: "General chat, writing, and routine work." };
}
