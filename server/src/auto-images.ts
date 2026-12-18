/**
 * Decide whether a chat request should get an automatic image strip.
 *
 * The model is free to call `search_web_and_images` itself, but many models
 * skip it for ordinary discussion prompts ("let's discuss React UI"). This
 * heuristic makes the visual part of the answer reliable without turning
 * every coding request into a gallery.
 */
export function autoImageQuery(text: string): string {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw || raw.length > 900) return "";
  if (/\b(?:no|without|don'?t|do not|stop|skip)\b[^.!?]{0,24}\bimages?\b/i.test(raw)) return "";

  const visual = /\b(ui|ux|design|dashboard|landing page|website|web site|web app|mobile app|component library|layout|wireframe|mockup|logo|icon|illustration|diagram|chart|graph|architecture|infographic|photo|picture|visual|look like|looks like|example|examples|inspiration|concept|product|device|gadget|car|phone|laptop|house|building|interior|fashion|outfit|place|city|travel|landmark|nature|animal|space|planet|galaxy|rocket|neural network|machine learning|react|vue|angular|svelte|tailwind|shadcn|css|html|algorithm|algorithms|pipeline|inference|training|dataset|datasets|visualization|visualisation|infographic|schematic|blueprint|vector|coding|code|software|framework|database|data science|datasci|analytics|login|signin|sign-in|signup|registration|authentication screen|login page|auth screen|login screen|loginform|loginscreen|flutter|expo|cross platform|crossplatform)\b/i;
  if (!visual.test(raw)) return "";

  const discussing = /\b(discuss|discussing|talk|explain|tell me|what|how|why|show me|show|ideas|examples|inspiration|design|compare|difference|look like|looks like|walk me through|help me understand|learn|research|thoughts|guide|overview|introduction|intro|meaning|concept|pipeline|architecture)\b/i;
  const directlyVisual = /\b(ui|ux|design|dashboard|logo|diagram|chart|photo|picture|look like|what does .+ look like|algorithm|architecture|visualization)\b/i;
  if (!discussing.test(raw) && !directlyVisual.test(raw)) return "";

  // Implementation and repair requests need code, not a reference gallery.
  if (/\b(fix|bug|error|debug|refactor|implement|write|code|compile|build|test|install|npm|git|deploy|rename|delete|remove|migrate|upgrade)\b/i.test(raw)) return "";

  let query = raw
    .replace(/\bwhat (?:does|do) (.+?) look like\b/i, "$1")
    .replace(/^(?:hey|hi|hello|ok|okay|so|please)\b[\s,:-]*/i, "")
    .replace(/^(?:let'?s|lets|can we|could we|i want to|i'd like to|i would like to|help me|i need to)\s+/i, "")
    .replace(/^(?:discuss|talk about|chat about|explain|tell me about|tell me|show me|show|walk me through|help me understand|learn about|research|compare|give me an overview of|overview of|introduction to|intro to|what is|what are|how does|what about)\s+/i, "")
    .replace(/^(?:some|a few|a|an|the)\s+/i, "")
    .replace(/\bplease\b/gi, "")
    .replace(/[?.!,;:]+$/g, "")
    .trim();

  if (query.length < 2 || /^(?:it|this|that|these|those|them|stuff|things?)$/i.test(query)) return "";
  return query.slice(0, 160);
}

/** Follow-up questions for a research/idea discussion, derived from the top hits. */
export function suggestFollowUps(query: string, images: { title: string }[]): string[] {
  const topic = String(query || "").trim().replace(/\s+/g, " ");
  const top = String(images[0]?.title || "").trim();
  const second = String(images[1]?.title || "").trim();
  const suggestions = new Set<string>([
    `Explain ${topic} in simple terms.`,
    ...(top ? [`What can you tell me about ${top}?`] : []),
    ...(second ? [`How do ${top} and ${second} compare?`] : []),
    `Show me a concrete example of ${topic}.`,
  ]);
  return [...suggestions].slice(0, 3);
}
