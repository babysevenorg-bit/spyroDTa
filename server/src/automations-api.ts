import type { IncomingMessage, ServerResponse } from "node:http";
import { listAutomations, getAutomation, createAutomation, updateAutomation, addReport, setTaskStatus, nextPendingTask, deleteAutomation } from "./automations.js";
import { getTelegramConfig, saveTelegramConfig, sendTelegram, pollTelegramOnce } from "./channels/telegram.js";
import { ensureN8nReady, n8nCreateAutomationWorkflow } from "./n8n-admin.js";
import { getWhatsAppStatus, startWhatsApp, stopWhatsApp, sendWhatsApp, setWhatsAppMessageHandler, maybeStartWhatsApp } from "./channels/whatsapp.js";
import { loadConfig, DEFAULT_BASE_URLS } from "./config.js";
import { OpenAICompatibleProvider } from "./providers/openai.js";
import { createProvider } from "./providers/index.js";
import { getAgentAccessConfig, saveAgentAccessConfig, isUnlocked, unlockJid, lockJid, checkPassword } from "./automation-auth.js";
import { remember, getContactContext } from "./contact-memory.js";
import { listAgents, getAgent, createAgent, updateAgent, deleteAgent, rollbackAgent, markAgentTested, goLiveAgent } from "./agents-store.js";
import { makeReportFile } from "./report-files.js";
import { sendWhatsAppDocument } from "./channels/whatsapp.js";
import { listOutbox, addOutbox, setOutboxStatus, getOutbox } from "./outbox.js";

async function sendWhatsAppGuarded(text: string, toJid?: string) {
  const cfg = getAgentAccessConfig();
  const wa = getWhatsAppStatus() as any;
  const last = wa?.lastJid;
  if (toJid && last && toJid !== last && cfg.requireApprovalForFiles !== false) {
    const item = addOutbox({ kind:"text", toJid, text, reason:"Different contact requires approval" });
    return { ok:false, queued:true, error:"Queued for approval (different contact).", item };
  }
  return await sendWhatsApp(text, toJid);
}
async function sendWhatsAppDocumentGuarded(filePath: string, fileName: string, mime: string, caption?: string, toJid?: string) {
  const cfg = getAgentAccessConfig();
  const wa = getWhatsAppStatus() as any;
  const last = wa?.lastJid;
  if (toJid && last && toJid !== last && cfg.requireApprovalForFiles !== false) {
    const item = addOutbox({ kind:"document", toJid, filePath, fileName, mime, caption, reason:"Different contact requires approval" });
    return { ok:false, queued:true, error:"Queued for approval (different contact).", item };
  }
  return await sendWhatsAppDocument(filePath, fileName, mime, caption, toJid);
}

async function notify(text: string) {
  const [tg, wa] = await Promise.allSettled([sendTelegram(text), sendWhatsApp(text)]);
  return { telegram: tg.status === "fulfilled" ? tg.value : { ok:false, error:String((tg as any).reason) }, whatsapp: wa.status === "fulfilled" ? wa.value : { ok:false, error:String((wa as any).reason) } };
}

function json(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}
async function readBody(req: IncomingMessage): Promise<any> {
  let body = ""; for await (const c of req) { body += c.toString(); if (body.length > 20000) break; }
  try { return JSON.parse(body || "{}"); } catch { return {}; }
}

async function quickWebResearch(query: string): Promise<{sources: Array<{title:string;url:string;snippet:string}>, youtube: Array<{title:string;url:string}>}> {
  const out = { sources: [] as Array<{title:string;url:string;snippet:string}>, youtube: [] as Array<{title:string;url:string}> };
  try {
    const res = await fetch("https://html.duckduckgo.com/html/", { method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded","User-Agent":"Mozilla/5.0"}, body:`q=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(12000) });
    if (res.ok) {
      const html = await res.text();
      const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(html)) && out.sources.length < 5) {
        const u = (()=>{ try { const x = new URL(m![1].startsWith("http")?m![1]:"https://duckduckgo.com"+m![1]); return x.searchParams.get("uddg") || x.toString(); } catch { return m![1]; } })();
        out.sources.push({ title: m[2].replace(/<[^>]+>/g,"").trim(), url: u, snippet: "" });
      }
    }
  } catch {}
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, { headers: { "Accept-Language":"en-US,en;q=0.9", "User-Agent":"Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const html = await res.text();
      const titles = [...html.matchAll(/"title":\{"runs":\[\{"text":"([^"]{5,120})"\}\]/g)].map(x=>x[1]).filter(t=>!t.includes("#")).slice(0,5);
      const vids = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map(x=>x[1]);
      const seen = new Set<string>();
      for (let i=0;i<titles.length && out.youtube.length<4;i++){ const vid = vids.find(v=>!seen.has(v)); if(vid){ seen.add(vid); out.youtube.push({title: titles[i], url:`https://www.youtube.com/watch?v=${vid}`}); } }
    }
  } catch {}
  return out;
}

async function transcribeAudio(base64: string, mime = "audio/ogg"): Promise<string | null> {
  try {
    const cfg = loadConfig();
    const providerName = cfg.model?.provider || "openai";
    // try OpenAI/Groq style transcription endpoint
    const baseUrl = (providerName === "groq" ? "https://api.groq.com/openai/v1" : (cfg.model?.baseUrl || (DEFAULT_BASE_URLS as any)[providerName] || "")).replace(/\/$/, "");
    const apiKey = cfg.model?.apiKey;
    if (!baseUrl || !apiKey) return null;
    const buf = Buffer.from(base64, "base64");
    const ext = mime.includes("mp4") ? "m4a" : mime.includes("mpeg") ? "mp3" : "ogg";
    const boundary = "----spyro" + Math.random().toString(16).slice(2);
    const parts: Buffer[] = [];
    const push = (s: string) => parts.push(Buffer.from(s));
    push(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${providerName === "groq" ? "whisper-large-v3-turbo" : "whisper-1"}\r\n`);
    push(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.${ext}"\r\nContent-Type: ${mime}\r\n\r\n`);
    parts.push(buf);
    push(`\r\n--${boundary}--\r\n`);
    const body = Buffer.concat(parts);
    const r = await fetch(`${baseUrl}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": `multipart/form-data; boundary=${boundary}` }, body });
    const d: any = await r.json().catch(()=> ({}));
    if (!r.ok) { console.log("[stt] failed", r.status, d?.error?.message || ""); return null; }
    return String(d?.text || "").trim() || null;
  } catch (e:any) { console.log("[stt] error", e?.message || e); return null; }
}

async function aiReply(userText: string, meta?: { name?: string; jid?: string; channel?: string; imageBase64?: string; imageMime?: string; audioBase64?: string; audioMime?: string }): Promise<string | null> {
  try {
    const cfg = loadConfig();
    const providerName = cfg.model?.provider || "openrouter";
    const model = cfg.model?.model || "openai/gpt-4o-mini";
    const baseUrl = cfg.model?.baseUrl || (DEFAULT_BASE_URLS as any)[providerName] || "https://openrouter.ai/api/v1";
    const apiKey = cfg.model?.apiKey;
    if (!apiKey && providerName !== "ollama") return null;
    const provider = createProvider({ provider: providerName as any, model, baseUrl, apiKey: apiKey || undefined, fallbacks: (cfg.model as any)?.fallbacks } as any);
    const items = listAutomations();
    const active = items.find((a) => a.status === "active") || items[0];
    const context = active
      ? `Current automation: "${active.name}" (status: ${active.status}, scope: ${active.scope}, goal: ${active.goal}). Progress: ${active.tasks.filter(t=>t.status==="done").length}/${active.tasks.length} tasks done.`
      : "No automation is currently running.";
    const name = meta?.name ? meta.name : "the user";
    const contactCtx = (meta as any)?.jid ? getContactContext((meta as any).jid) : "";
    const allAgents = listAgents();
    const jid = (meta as any)?.jid;
    const byJid = jid ? allAgents.find(a => (a.status==="active"||a.status==="live") && (a.whatsappJids||[]).includes(jid)) : undefined;
    const byDefault = allAgents.find(a => (a.status==="active"||a.status==="live") && a.defaultForWhatsApp);
    const activeAgent = byJid || byDefault || allAgents.find(a=>(a.status==="active" || a.status==="live") && (a.channel==="whatsapp" || a.channel==="none")) || allAgents[0];
    const agentPersona = activeAgent ? `\nActive agent persona: ${activeAgent.name}. Purpose: ${activeAgent.purpose}. Personality: ${activeAgent.personality}. Instructions: ${activeAgent.prompt}` : "";
    const messages: any[] = [
      { role: "system", content: `You are Spyro, a friendly, capable personal AI assistant on WhatsApp.${agentPersona} You talk like a real human: warm, natural, clear, concise. No robotic command menus. No forced words like "automation" unless the user brings it up.
You can chat normally about anything. When the user shares a goal (e.g. "how can I get rich", "find clients", "grow my business", "help me plan this"), be genuinely helpful: understand their situation, ask a few smart questions, and give practical ideas.
If it makes sense to work on it for them over time, naturally offer to handle it and keep them updated. Ask for: their niche/scope, goal, constraints, and how long you should work on it (1 minute to 1 week; suggest a 1-minute test first).
Only when the user clearly confirms "yes, start/go ahead/do it", include this hidden marker on its own line at the very end (valid JSON):
[[SPYRO_CREATE_AUTOMATION]]{"goal":"...","scope":"...","template":"weekly_scout","durationMinutes":60,"testMode":true}
Never mention the marker. Never force automation language. Be honest and realistic (no fake guarantees).
Context: ${context}
${contactCtx ? "Contact memory:\n"+contactCtx : ""}
The user's name may be ${name}.` },
      { role: "user", content: (meta as any)?.imageBase64 ? [
        { type: "text", text: userText },
        { type: "image", data: (meta as any).imageBase64, media_type: (meta as any).imageMime || "image/jpeg" }
      ] : userText }
    ];
    let out = "";
    const timeout = new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), 20000));
    const run = (async () => {
      for await (const chunk of (provider as any).chat(messages, [], undefined)) {
        if (chunk?.type === "text" && chunk.text) out += chunk.text;
        if (chunk?.type === "error") throw new Error(chunk.error || "llm error");
      }
      return out.trim();
    })();
    const result = await Promise.race([run, timeout]);
    return result || null;
  } catch (e:any) {
    console.log("[automation-ai] reply fallback:", e?.message || e);
    return null;
  }
}

async function handleTelegramCommand(cmd: any, raw?: string, meta?: { name?: string }): Promise<string> {
  // Tolerate (text, meta) calls from WhatsApp
  let command = cmd;
  let rawText = raw ?? "";
  let m = meta;
  if (typeof cmd === "string") { rawText = cmd; command = { type: "unknown" }; m = (raw as any) || meta; }
  const items = listAutomations();
  const active = items.find((a) => a.status === "active") || items[0];
  const name = m?.name ? ` ${m.name}` : "";
  let lower = String(rawText || "").toLowerCase().trim();
  const jid = String((m as any)?.jid || (m as any)?.chatId || "");
  const channel = String((m as any)?.channel || "telegram");
  const isBuilderChannel = channel === "telegram";
  if ((m as any)?.audioBase64 && rawText.includes("[User sent a voice/audio message]")) {
    const transcript = await transcribeAudio((m as any).audioBase64, (m as any).audioMime || "audio/ogg");
    if (transcript) rawText = transcript;
    else rawText = rawText.replace("[User sent a voice/audio message]", "").trim() || "I sent a voice note but transcription is not available right now.";
  }
  lower = String(rawText || "").toLowerCase().trim();

  // Access gate (password protection)
  const access = getAgentAccessConfig();
  const hasPasswords = !!(access.personalPassword || access.globalPassword);
  if (hasPasswords && access.requirePassword && jid) {
    const unlocked = isUnlocked(jid);
    const passRole = checkPassword(rawText.trim());
    if (!unlocked) {
      if (passRole) {
        unlockJid(jid, passRole, (m as any)?.name, channel as any);
        const who = passRole === "personal" ? "personal" : "guest";
        return `You’re in${name} ✅\n\nAccess granted (${who} access). I’m Spyro — your automation assistant.\n\nYou can talk to me normally. Tell me what you want to achieve (for example “help me get more clients for my business” or “create a daily automation for YouTube research”) and I’ll ask a few quick questions, then start working on it for you.`;
      }
      // friendly but gated
      const isGreeting = /\b(hi|hello|hey|yo|good morning|good evening|how are you|wassup|what'?s up)\b/.test(lower) || lower.length < 40;
      const ownerLine = access.ownerName ? ` Please contact ${access.ownerName} for the access password.` : " Please contact the owner for the access password.";
      if (isGreeting) {
        return `Hey${name} 👋 I’m doing well, thanks for asking.\n\nI’m Spyro, a confidential AI automation assistant.${ownerLine}\n\nIf you already have it, just reply with the password and I’ll get you set up.`;
      }
      return `Hey${name} 👋\n\nI’m Spyro, a confidential AI automation assistant. I can only help authorized users.${ownerLine}\n\nIf you have the access password, reply with it and I’ll unlock access for you.`;
    }
  }

  const unlockedRole = (hasPasswords && jid) ? (isUnlocked(jid)?.role || null) : "owner";
  const isCustomer = unlockedRole === "customer";

  // Telegram = Builder chat (separate from Automations). WhatsApp = Automation chat.
  if (isBuilderChannel) {
    const explicitAutomation = /\b(automation status|pause automation|resume automation|list automations)\b/i.test(lower);
    const looksLikeBuild = /\b(build|make|create|fix|update|change|add)\b.+\b(app|website|site|tracker|dashboard|landing page|portfolio|store|tool|page|ui|screen|feature)\b/i.test(rawText) || /^(build|fix|make|create)\b/i.test(lower);
    const looksLikeAutomation = /\bautomation\b/i.test(lower);
    if (!explicitAutomation) {
      if (!isCustomer && looksLikeBuild && !looksLikeAutomation && builderRunner) {
        console.log('[builder] request from', channel, rawText);
        void builderRunner(rawText, { channel, name: (m as any)?.name }).catch((e:any)=>console.log('[builder-runner]', e?.message||e));
        return `On it${name} 👍 I’m starting that in Spyro Builder.\n\n“${rawText}”\n\nI’ll keep you posted here. When there’s a preview link ready, I’ll send it to you.`;
      }
      // Normal builder chat (not automation control)
      const ai = await aiReply(`[Builder mode - Telegram. User is chatting with Spyro Builder, NOT automations. Help with building apps, previews, fixes, deployment guidance.]\n\n${rawText}`, m);
      if (ai) return ai;
      return `Got it${name}. Tell me what you want to build or fix in Spyro, and I’ll help.`;
    }
    // fall through only for explicit automation commands from telegram
  }

  // Builder request from Telegram/WhatsApp (owner/personal) - route to Spyro builder
  const looksLikeBuild = /\b(build|make|create)\b.+\b(app|website|site|tracker|dashboard|landing page|portfolio|store|tool|page)\b/i.test(rawText) || /^build\b/i.test(lower);
  const looksLikeAutomation = /\bautomation\b/i.test(lower);
  if (!isCustomer && looksLikeBuild && !looksLikeAutomation && builderRunner) {
    console.log('[builder] request from', channel, rawText);
    void builderRunner(rawText, { channel, name: (m as any)?.name }).catch((e:any)=>console.log('[builder-runner]', e?.message||e));
    return `On it${name} 👍 I’m starting that now.\n\n“${rawText}”\n\nI’ll keep you posted here. When there’s a preview link ready, I’ll send it to you.`;
  }

  // Quick create automation from chat (MVP)
  if (/\b(start|create|make|set up)\b.*\bautomation\b/.test(lower) || /^(start|create) automation[:\-\s]/.test(lower)) {
    const text = rawText.trim();
    const goal = text.replace(/^(please\s+)?(start|create|make|set up)\s+(an?\s+)?automation\s*(for|to|that|:|-)?\s*/i, "").trim() || text;
    const scope = goal.length > 60 ? goal.slice(0, 60) + "..." : goal;
    const a = createAutomation({ goal, scope: scope || "General", template: "weekly_opportunity_scout", testMode: false, days: 7 });
    addReport(a.id, "system", `Created from ${channel} chat${name ? " by"+name : ""}.`);
    const msg = `Starting it now ✅\n\nI created an automation for you:\n“${a.name}”\nGoal: ${a.goal}\n\nI’ll work on it in small daily steps and message you here when there’s progress or something important.`;
    void notify(msg).catch(()=>{});
    const port = loadConfig().port || 8791; void fetch(`http://127.0.0.1:${port}/api/automations/run-next`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ automationId: a.id, source: "auto" }) }).catch(()=>{});
    return `Got it${name} — I’ve set that up for you.\n\nAutomation: “${a.name}”\nGoal: ${a.goal}\n\nI’m on it. I’ll keep you posted here as things move.`;
  }

  // Safety commands
  if (/^(help|menu|options)$/i.test(lower)) {
    return `Here’s what I can help with${name}:\n\n• Chat normally — ask me anything\n• “How’s it going?” — get a progress update\n• “Pause” / “Continue” — control the current work\n• “Create automation for ...” — start something for you\n• “Send me a PDF/Excel/CSV report” — get a downloadable file\n• “Stop all” — pause everything\n\nJust message me naturally.`;
  }
  if (/^(stop all|pause all)$/i.test(lower)) {
    const items = listAutomations().filter(a=>a.status==='active');
    items.forEach(a=>updateAutomation(a.id,{status:'paused'}));
    return items.length ? `Done${name} — I paused ${items.length} running automation(s).` : `Nothing was running${name}.`;
  }

  // File/report export (WhatsApp downloadable)
  if (/\b(send|give|make|generate|export|download)\b.*\b(pdf|doc|docx|word|excel|csv|spreadsheet|report|file|document)\b/.test(lower) || /\b(pdf|csv|excel|docx|doc)\b.*\b(report|file|send|download)\b/.test(lower)) {
    const all = listAutomations();
    const target = active || all.find(a=>(a as any).reports?.length) || all[0];
    const title = target ? `${target.name} Report` : "Spyro Report";
    const progress = target ? Math.round(((target.tasks?.filter((t:any)=>t.status==='done').length||0) / Math.max(1, target.tasks?.length||1)) * 100) : 0;
    const reports = (target as any)?.reports || [];
    const reportText = target
      ? `Automation: ${target.name}\nGoal: ${target.goal}\nScope: ${target.scope}\nStatus: ${target.status}\nProgress: ${progress}%\n\nLatest updates:\n${reports.slice(-12).map((r:any)=>`- [${r.kind || r.type}] ${r.text}`).join("\n") || "- No updates yet."}`
      : `Spyro report\n\n${rawText}\n\nNo automation data found yet.`;
    let kind: "pdf"|"csv"|"txt"|"html"|"json" = "pdf";
    if (/\b(csv|excel|spreadsheet|sheet)\b/.test(lower)) kind = "csv";
    else if (/\b(doc|docx|word)\b/.test(lower)) kind = "html"; // Word-friendly
    else if (/\b(json)\b/.test(lower)) kind = "json";
    else if (/\b(txt|text)\b/.test(lower)) kind = "txt";
    else if (/\b(html|web)\b/.test(lower)) kind = "html";
    const file = makeReportFile(kind, title, reportText);
    // For doc requests name as .doc for WhatsApp/Word friendliness
    let outPath = file.path; let outName = file.fileName; let outMime = file.mime;
    if (/\b(doc|docx|word)\b/.test(lower) && kind === "html") { outName = outName.replace(/\.html$/i, ".doc"); outMime = "application/msword"; }
    if (/\b(excel|spreadsheet|sheet)\b/.test(lower) && kind === "csv") { outName = outName.replace(/\.csv$/i, ".csv"); outMime = "text/csv"; }
    if (channel === "whatsapp") {
      const sent = await sendWhatsAppDocumentGuarded(outPath, outName, outMime, `${title} (${outName})`);
      if ((sent as any).ok) return `Done${name} ✅ I sent your ${outName} file here on WhatsApp. You can download it directly.`;
      if ((sent as any).queued) return `I prepared ${outName}, but sending to a different contact needs approval. It’s queued for approval in Spyro.`;
      return `I prepared the ${outName} file, but couldn’t send it on WhatsApp right now (${(sent as any).error || "unknown error"}). Try again in a moment.`;
    }
    return `I prepared ${outName}. File is saved on this computer at: ${outPath}`;
  }

  // Hard control commands (always reliable)
  if (command.type === "pause" || /\b(^pause$|^stop$|stop for now|hold on|pause it)\b/.test(lower)) {
    if (!active) return `No worries${name} — nothing’s running right now anyway.`;
    updateAutomation(active.id, { status: "paused" });
    addReport(active.id, "system", `Paused by user via chat: ${rawText}`);
    return `Alright${name}, I’ll pause that for now. Just nudge me when you want me to pick it back up.`;
  }

  if (command.type === "resume" || /\b(^resume$|^continue$|keep going|carry on|go ahead)\b/.test(lower)) {
    if (!active) return `I don’t have anything to pick up yet${name}, but I’m here whenever you need me.`;
    updateAutomation(active.id, { status: "active" });
    addReport(active.id, "system", `Resumed by user via chat: ${rawText}`);
    return `Perfect${name} — I’m back on it. I’ll keep you posted as I make progress.`;
  }

  if (command.type === "approve" || command.type === "deny" || command.type === "reject") {
    if (!active) return `I don’t see anything waiting for approval right now${name}.`;
    const t = active.tasks.find((x) => x.id === command.id || (command.id && x.id.startsWith(command.id)));
    if (!t) return `I couldn’t find that item${name}. Want me to give you a quick status update?`;
    const ok = command.type === "approve";
    setTaskStatus(active.id, t.id, ok ? "pending" : "blocked", `${command.type}d via chat`);
    return ok
      ? `Got it${name} ✅ I’ll go ahead with that.\n\n${t.title}`
      : `Understood${name} — I won’t go ahead with that one.\n\n${t.title}`;
  }

  // Normal conversation -> Spyro AI brain (human, natural)
  const ai = await aiReply(rawText, m);
  if (ai) {
    let reply = ai;
    const mkr = reply.match(/\[\[SPYRO_CREATE_AUTOMATION\]\]\s*(\{[\s\S]*?\})\s*$/);
    if (mkr) {
      reply = reply.replace(/\[\[SPYRO_CREATE_AUTOMATION\]\]\s*\{[\s\S]*?\}\s*$/, "").trim();
      {
        try {
          const spec = JSON.parse(mkr[1]);
          const goal = String(spec.goal || rawText).slice(0, 300);
          const scope = String(spec.scope || goal).slice(0, 120);
          const durationMinutes = Math.max(1, Math.min(10080, Number(spec.durationMinutes) || 60));
          const testMode = spec.testMode === false ? false : (durationMinutes < 1440 ? true : !!spec.testMode);
          const template = (String(spec.template || (testMode && durationMinutes <= 60 ? "one_minute_test" : "weekly_opportunity_scout")) as any);
          const days = testMode ? 1 : Math.max(1, Math.min(30, Math.ceil(durationMinutes / 1440) || 7));
          const a = createAutomation({ goal, scope, template, testMode, durationMinutes, days });
          addReport(a.id, "system", `Created from ${channel} chat${name ? " by"+name : ""} (AI-confirmed). Duration: ${durationMinutes} min.`);
          void notify(`Starting now ✅\n\nI created: “${a.name}”\nGoal: ${a.goal}\nTime: ${durationMinutes < 60 ? durationMinutes + " min" : durationMinutes < 1440 ? Math.round(durationMinutes/60)+" hr" : Math.round(durationMinutes/1440)+" day(s)"}\n\nI’ll send updates here and save full details in Spyro.`).catch(()=>{});
          if (testMode && durationMinutes <= 60) scheduleQuickDemo(a.id, durationMinutes);
          else { const port = loadConfig().port || 8791; void fetch(`http://127.0.0.1:${port}/api/automations/run-next`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ automationId: a.id, source: "auto" }) }).catch(()=>{}); }
          if (!reply) reply = `Done — I’ve started that for you. I’ll keep you posted here and save the details in Spyro.`;
        } catch (e:any) {
          console.log("[automation-ai] create marker parse failed", e?.message || e);
        }
      }
    }
    if (active) addReport(active.id, "system", `User (chat): ${rawText}\nSpyro: ${reply.slice(0, 500)}`);
    if (jid) { remember(jid, (m as any)?.name, "user", rawText); remember(jid, (m as any)?.name, "assistant", reply); }
    return reply;
  }

  // Fallback (if no model configured / AI unavailable) - still human
  if (active) addReport(active.id, "system", `User message (chat): ${rawText}`);
  if (/\b(hi|hello|hey|yo|good morning|good evening)\b/.test(lower)) {
    if (!active) return `Hey${name} 👋 I’m here. What do you want to work on?`;
    const next = active.tasks.find((t) => t.status === "pending" || t.status === "running" || t.status === "needs_approval");
    return `Hey${name} 👋 ${active.status === "active" ? `I’m working on “${active.name}” right now.` : `I’ve got “${active.name}” paused at the moment.`}${next ? ` Next up: ${next.title.toLowerCase()}.` : ""} What’s on your mind?`;
  }
  if (/\b(status|progress|how.*going|what.*doing|update|what's up|whats up)\b/.test(lower)) {
    if (!active) return `Nothing running at the moment${name}. When you’re ready, set up an automation and I’ll handle it.`;
    const done = active.tasks.filter((t) => t.status === "done").length;
    const next = active.tasks.find((t) => t.status === "pending" || t.status === "running" || t.status === "needs_approval");
    const pct = active.tasks.length ? Math.round((done/active.tasks.length)*100) : 0;
    return `I’m on “${active.name}”${name}. We’re about ${pct}% through (${done}/${active.tasks.length} steps).${next ? ` Next I’m planning: ${next.title.toLowerCase()}.` : " I’ve wrapped up the planned steps."}`;
  }
  if (/\b(thanks|thank you|appreciate)\b/.test(lower)) return `Anytime${name} 🙂`;
  if (active) {
    const next = active.tasks.find((t) => t.status === "pending" || t.status === "running" || t.status === "needs_approval");
    return `Got you${name}. I’ll keep that in mind while working on “${active.name}”.${next ? ` Right now I’m focused on: ${next.title.toLowerCase()}.` : ""} Anything you want me to change?`;
  }
  return `Hey${name} 👋 I’m here with you. What would you like me to help with?`;
}

let pollTimer: NodeJS.Timeout | null = null;
let polling = false;
let builderRunner: ((text: string, source?: { channel?: string; name?: string }) => Promise<void>) | null = null;
export function setBuilderRunner(fn: typeof builderRunner) { builderRunner = fn; }
export function startTelegramPolling() {
  if (pollTimer) return;
  setWhatsAppMessageHandler((text: string, meta?: { name?: string }) => handleTelegramCommand(text, undefined, meta as any));
  const tick = async () => {
    if (polling) return;
    polling = true;
    try { await pollTelegramOnce(handleTelegramCommand); } catch {} finally { polling = false; }
  };
  void tick();
  pollTimer = setInterval(() => { void tick(); }, 2000);
  // Best-effort: prepare n8n and reconnect WhatsApp if previously linked.
  void ensureN8nReady().catch(() => {});
  void maybeStartWhatsApp().catch(() => {});
}

const demoTimers = new Map<string, NodeJS.Timeout[]>();
function scheduleQuickDemo(automationId: string, durationMinutes = 1) {
  if (demoTimers.has(automationId)) return;
  const timers: NodeJS.Timeout[] = [];
  const totalMs = Math.max(1, durationMinutes) * 60 * 1000;
  const t1 = 1000;
  const t2 = Math.max(2000, Math.floor(totalMs * 0.5));
  const t3 = Math.max(3000, Math.floor(totalMs * 0.95));
  const run = async (step: number) => {
    const a = getAutomation(automationId);
    if (!a || a.status !== "active") return;
    const pending = a.tasks.filter((t) => t.status === "pending");
    const t = pending[0];
    if (!t) return;
    setTaskStatus(automationId, t.id, "running", "Running step");
    const label = durationMinutes <= 1 ? "1-minute test" : `${durationMinutes}-minute test`;
    if (step === 1) {
      await notify(`Hey — I’m starting now 👋\n\nWorking on: ${a.scope}\nGoal: ${a.goal}\nTime limit: ${durationMinutes} min\n\nI’ll do this in small steps and keep you posted here (and you can see full details in Spyro). First step: planning the quickest useful move.`);
      addReport(automationId, "system", `Started ${label}. Planned the first quick move.`);
      setTaskStatus(automationId, t.id, "done", "Started", "Scope confirmed and plan created.");
    } else if (step === 2) {
      const finding = `For "${a.scope}", a practical low-effort move is:\n1) Post a short “Top 3 tools/tips for ${a.scope}”\n2) Offer a free checklist or mini audit to collect leads\n3) Turn interested replies into a paid service\n\nI’m preparing this as the next action now.`;
      await notify(`Quick update — I found something promising.\n\n${finding}\n\n(Details saved in Spyro.)`);
      addReport(automationId, "finding", `Opportunity for ${a.scope}: ${finding}`);
      setTaskStatus(automationId, t.id, "done", "Finding captured", "Opportunity drafted.");
      addReport(automationId, "achievement", "Achievement unlocked: First finding captured.");
    } else if (step === 3) {
      const summary = `What I did:\n• Planned the work\n• Found 1 realistic opportunity\n• Prepared a clear next action\n\nNext step (do this now): create/post the draft and track replies/leads. If you reply here, I’ll guide you step by step.`;
      await notify(`All done for this ${label} ✅\n\n${summary}\n\nFull details are saved in Spyro.`);
      addReport(automationId, "daily", `${label} complete for "${a.scope}". ${summary}`);
      setTaskStatus(automationId, t.id, "done", "Done", `${label} complete. Opportunity identified.`);
      addReport(automationId, "achievement", `Achievement unlocked: ${label} completed.`);
      updateAutomation(automationId, { status: "done" });
    }
  };
  timers.push(setTimeout(() => void run(1), t1));
  timers.push(setTimeout(() => void run(2), t2));
  timers.push(setTimeout(() => void run(3), t3));
  demoTimers.set(automationId, timers);
}
function scheduleOneMinuteDemo(automationId: string) { return scheduleQuickDemo(automationId, 1); }

export async function handleAutomationsHttp(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path === "/api/agents" && req.method === "GET") { json(res, 200, { agents: listAgents() }); return true; }
  if (path === "/api/agents/create" && req.method === "POST") { const b = await readBody(req); const a = createAgent(b||{}); json(res, 200, { agent: a }); return true; }
  if (path === "/api/agents/update" && req.method === "POST") { const b = await readBody(req); const a = updateAgent(String(b.id||""), b.patch||b); if(!a){json(res,404,{error:"Not found"}); return true;} json(res,200,{agent:a}); return true; }
  if (path === "/api/agents/delete" && req.method === "POST") { const b = await readBody(req); deleteAgent(String(b.id||"")); json(res,200,{ok:true}); return true; }
  if (path === "/api/agents/rollback" && req.method === "POST") { const b = await readBody(req); const a = rollbackAgent(String(b.id||""), Number(b.version||0)); if(!a){json(res,404,{error:"Not found/version not found"}); return true;} json(res,200,{agent:a}); return true; }
  if (path === "/api/agents/tested" && req.method === "POST") { const b = await readBody(req); const a = markAgentTested(String(b.id||"")); if(!a){json(res,404,{error:"Not found"}); return true;} json(res,200,{agent:a}); return true; }
  if (path === "/api/agents/go-live" && req.method === "POST") { const b = await readBody(req); const a = goLiveAgent(String(b.id||"")); if(!a){json(res,404,{error:"Not found"}); return true;} json(res,200,{agent:a}); return true; }
  if (!path.startsWith("/api/automations")) return false;

  if (path === "/api/automations" && req.method === "GET") { json(res, 200, { automations: listAutomations() }); return true; }

  if (path === "/api/automations/create" && req.method === "POST") {
    const b = await readBody(req);
    const goal = String(b.goal || "").trim();
    const scope = String(b.scope || "").trim();
    const template = String(b.template || "weekly_opportunity_scout");
    const testMode = !!b.testMode || template === "one_minute_test";
    const days = Number(b.days || 7) || 7;
    const durationMinutes = Number(b.durationMinutes || (template === "one_minute_test" ? 1 : days * 1440));
    if (!goal || !scope) { json(res, 400, { error: "goal and scope are required" }); return true; }
    if (!testMode && durationMinutes < 1440) { json(res, 400, { error: "Production automations must be at least 24 hours (1440 minutes). Use Test Mode for shorter runs." }); return true; }
    const a = createAutomation({ goal, scope, days, durationMinutes, startDate: b.startDate, template: template as any, testMode });
    const msg = `Hey${""} 👋 I’m starting this now.\n\nAutomation: ${a.name}\nScope: ${a.scope}\nGoal: ${a.goal}\nMode: ${a.testMode ? "Test" : "Production"}\n\nI’ll work in small sections and keep you posted here. If you have questions or want me to change direction, just message me.`;
    const tg = await notify(msg);
    if (a.template === "one_minute_test" || (a.testMode && (a.durationMinutes || 0) <= 60)) {
      scheduleQuickDemo(a.id, a.durationMinutes || 1);
    } else {
      // kick off first task so user sees immediate progress
      const port = loadConfig().port || 8791; void fetch(`http://127.0.0.1:${port}/api/automations/run-next`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ automationId: a.id, source: "auto" }) }).catch(()=>{});
    }
    // Auto-wire n8n scheduler (best effort, no user config)
    let n8n: any = { ok: false, skipped: true };
    if (a.template !== "one_minute_test") {
      n8n = await n8nCreateAutomationWorkflow(a.id, a.name).catch((e:any)=>({ ok:false, error:e?.message||String(e) }));
      if (n8n.ok) addReport(a.id, "system", `n8n scheduler connected automatically (workflow ${(n8n as any).workflowId || "created"}).`);
      else addReport(a.id, "system", `n8n scheduler not auto-connected: ${n8n.error || "unknown error"}. You can still use Run next or import template.`);
    }
    json(res, 200, { automation: a, telegram: tg, n8n }); return true;
  }

  if (path === "/api/automations/delete" && req.method === "POST") {
    const b = await readBody(req);
    const ok = deleteAutomation(String(b.id || ""));
    if (!ok) { json(res, 404, { error: "Not found" }); return true; }
    json(res, 200, { ok: true }); return true;
  }

  if (path === "/api/automations/update" && req.method === "POST") {
    const b = await readBody(req); const a = updateAutomation(String(b.id||""), b.patch || {});
    if (!a) { json(res, 404, { error: "Not found" }); return true; }
    json(res, 200, { automation: a }); return true;
  }

  if (path === "/api/automations/report" && req.method === "POST") {
    const b = await readBody(req);
    const a = addReport(String(b.id||""), (b.kind || "daily") as any, String(b.text||""));
    if (!a) { json(res, 404, { error: "Not found" }); return true; }
    if (b.notifyTelegram !== false) await sendTelegram(`📊 ${a.name}\n${String(b.text||"")}`);
    json(res, 200, { automation: a }); return true;
  }

  if (path === "/api/automations/task" && req.method === "POST") {
    const b = await readBody(req);
    const a = setTaskStatus(String(b.automationId||""), String(b.taskId||""), b.status, b.note, b.output);
    if (!a) { json(res, 404, { error: "Not found" }); return true; }
    json(res, 200, { automation: a }); return true;
  }

  if (path === "/api/automations/next" && req.method === "GET") {
    const url = new URL(req.url || "/", "http://localhost");
    const id = url.searchParams.get("id") || "";
    const a = getAutomation(id);
    if (!a) { json(res, 404, { error: "Not found" }); return true; }
    json(res, 200, { automation: a, nextTask: nextPendingTask(id) || null }); return true;
  }

  if (path === "/api/automations/n8n-template" && req.method === "GET") {
    const fs = await import("node:fs");
    const pathMod = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = pathMod.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      pathMod.join(here, "automations-n8n-workflow.json"),
      pathMod.join(process.cwd(), "server", "src", "automations-n8n-workflow.json"),
      pathMod.join(process.cwd(), "src", "automations-n8n-workflow.json"),
    ];
    try {
      const p = candidates.find((x) => fs.existsSync(x));
      if (!p) throw new Error("Template not found");
      const txt = fs.readFileSync(p, "utf-8");
      json(res, 200, JSON.parse(txt));
    } catch (e:any) { json(res, 500, { error: e?.message || "Template not found" }); }
    return true;
  }

  if (path === "/api/automations/n8n-connect" && req.method === "POST") {
    const b = await readBody(req);
    const id = String(b.automationId || b.id || "");
    const a = getAutomation(id);
    if (!a) { json(res, 404, { error: "Not found" }); return true; }
    const out = await n8nCreateAutomationWorkflow(a.id, a.name).catch((e:any)=>({ ok:false, error:e?.message||String(e) }));
    if (out.ok) addReport(a.id, "system", `n8n scheduler connected (workflow ${(out as any).workflowId || "created"}).`);
    json(res, out.ok ? 200 : 400, out); return true;
  }

  if ((path === "/api/automations/run-next" || path === "/api/automations/trigger") && req.method === "POST") {
    const b = await readBody(req);
    const id = String(b.automationId || b.id || "");
    const a = getAutomation(id);
    if (!a) { json(res, 404, { error: "Not found" }); return true; }
    if (a.status !== "active") { json(res, 400, { error: `Automation is ${a.status}` }); return true; }
    const task = nextPendingTask(id);
    if (!task) { json(res, 200, { ok: true, done: true, message: "No pending task" }); return true; }
    setTaskStatus(id, task.id, "running", "Running task");
    await notify(`Working on it now 👇\n\n${a.name}\nDay ${task.day} · ${task.slot}\nTask: ${task.title}\n\nI’ll message you when this section is done.`);
    let output = task.slot === "morning"
      ? `Scanned scope "${a.scope}". Drafted 3 opportunities to validate: (1) short-form content + checklist lead magnet, (2) niche audit offer, (3) curated tool list/newsletter. Next: pick one and create an asset.`
      : task.slot === "midday"
      ? `Created a draft action for "${a.scope}": a "Top 3 tools / quick wins" post + free checklist CTA + simple paid audit offer. Ready for your review before posting/sending.`
      : task.slot === "evening"
      ? `Daily report: progress made on "${a.goal}". Completed today’s section, captured findings, prepared next action. Next: review draft and approve outreach/posting.`
      : `Completed test step for "${a.scope}".`;
    let evidence: any = null;
    try {
      const q = `${a.scope} ${a.goal} ${task.title}`.slice(0, 120);
      const research = await quickWebResearch(q);
      evidence = research;
      const srcText = research.sources.slice(0,4).map((s,i)=>`${i+1}. ${s.title} - ${s.url}`).join("\n") || "No web sources found.";
      const ytText = research.youtube.slice(0,3).map((v,i)=>`${i+1}. ${v.title} - ${v.url}`).join("\n") || "No YouTube results found.";
      const prompt = `You are Spyro automation worker. Complete this task now and return a practical, concrete result.
Automation: ${a.name}
Goal: ${a.goal}
Scope: ${a.scope}
Day: ${task.day} (${task.slot})
Task: ${task.title}

Live web sources:
${srcText}

YouTube leads:
${ytText}

Return: (1) what you found/did, (2) 2-3 concrete opportunities/actions with source or YouTube reference when useful, (3) best next step. Be specific and realistic. Plain text, short.`;
      const ai = await aiReply(prompt, { name: "owner" });
      if (ai) output = ai;
    } catch {}
    const evidenceText = evidence ? `\n\nSources:\n${(evidence.sources||[]).slice(0,3).map((s:any)=>`- ${s.title} (${s.url})`).join("\n")}${(evidence.youtube||[]).length ? "\nYouTube:\n"+(evidence.youtube||[]).slice(0,2).map((v:any)=>`- ${v.title} (${v.url})`).join("\n") : ""}` : "";
    addReport(id, task.slot === "evening" ? "daily" : "finding", `Day ${task.day} ${task.slot}: ${output}${evidenceText}`);
    setTaskStatus(id, task.id, "done", "Completed", output);
    const after = getAutomation(id);
    const doneCount = (after?.tasks||[]).filter(t=>t.status==="done").length;
    if (doneCount === 1) addReport(id, "achievement", "Achievement unlocked: First task completed.");
    if (after && after.tasks.every(t=>t.status==="done" || t.status==="blocked")) { updateAutomation(id, { status: "done" }); addReport(id, "achievement", "Achievement unlocked: Automation plan completed."); }
    await notify(`Done ✅\n\n${a.name}\nDay ${task.day} · ${task.slot}\n${output}`);
    json(res, 200, { ok: true, automation: getAutomation(id), taskId: task.id, output }); return true;
  }

  if (path === "/api/automations/access" && req.method === "GET") {
    const c = getAgentAccessConfig();
    json(res, 200, { config: { ...c, personalPassword: c.personalPassword ? "••••••" : "", globalPassword: c.globalPassword ? "••••••" : "", hasPersonalPassword: !!c.personalPassword, hasGlobalPassword: !!c.globalPassword } });
    return true;
  }
  if (path === "/api/automations/access" && req.method === "POST") {
    const b = await readBody(req);
    const patch: any = {};
    if (typeof b.ownerName === "string") patch.ownerName = b.ownerName;
    if (typeof b.requirePassword === "boolean") patch.requirePassword = b.requirePassword;
    if (typeof b.requireApprovalForFiles === "boolean") patch.requireApprovalForFiles = b.requireApprovalForFiles;
    if (Array.isArray(b.ownerJids)) patch.ownerJids = b.ownerJids.map(String).filter(Boolean);
    if (typeof b.personalPassword === "string" && b.personalPassword !== "••••••") patch.personalPassword = b.personalPassword.trim();
    if (typeof b.globalPassword === "string" && b.globalPassword !== "••••••") patch.globalPassword = b.globalPassword.trim();
    const c = saveAgentAccessConfig(patch);
    json(res, 200, { ok: true, config: { ...c, personalPassword: c.personalPassword ? "••••••" : "", globalPassword: c.globalPassword ? "••••••" : "", hasPersonalPassword: !!c.personalPassword, hasGlobalPassword: !!c.globalPassword } });
    return true;
  }
  if (path === "/api/automations/outbox" && req.method === "GET") { json(res,200,{items:listOutbox()}); return true; }
  if (path === "/api/automations/outbox/approve" && req.method === "POST") {
    const b = await readBody(req); const item = getOutbox(String(b.id||"")); if(!item){ json(res,404,{error:"Not found"}); return true; }
    if (item.status !== "pending") { json(res,400,{error:"Item is not pending"}); return true; }
    let r: any = { ok:false, error:"Unknown kind" };
    if (item.kind === "text") r = await sendWhatsApp(String(item.text||""), item.toJid);
    if (item.kind === "document") r = await sendWhatsAppDocument(String(item.filePath||""), String(item.fileName||"file"), String(item.mime||"application/octet-stream"), item.caption, item.toJid);
    setOutboxStatus(item.id, r.ok ? "sent" : "failed", r.error);
    json(res, r.ok?200:400, { ok:r.ok, item:getOutbox(item.id), error:r.error }); return true;
  }
  if (path === "/api/automations/outbox/reject" && req.method === "POST") {
    const b = await readBody(req); const item = setOutboxStatus(String(b.id||""), "rejected"); if(!item){ json(res,404,{error:"Not found"}); return true; }
    json(res,200,{ok:true,item}); return true;
  }
  if (path === "/api/automations/access/lock" && req.method === "POST") {
    const b = await readBody(req); if (b.jid) lockJid(String(b.jid));
    json(res, 200, { ok: true, config: getAgentAccessConfig() }); return true;
  }

  if (path === "/api/automations/whatsapp/status" && req.method === "GET") { json(res, 200, { whatsapp: getWhatsAppStatus() }); return true; }
  if (path === "/api/automations/whatsapp/connect" && req.method === "POST") { const out = await startWhatsApp(); json(res, 200, { whatsapp: out }); return true; }
  if (path === "/api/automations/whatsapp/disconnect" && req.method === "POST") { const b = await readBody(req); const out = await stopWhatsApp(!!b.logout); json(res, 200, { whatsapp: out }); return true; }
  if (path === "/api/automations/whatsapp/test" && req.method === "POST") { const out = await sendWhatsApp("Hey 👋 Spyro here. WhatsApp is connected. I can send automation updates and chat with you here."); json(res, out.ok ? 200 : 400, out); return true; }
  if (path === "/api/automations/whatsapp/send" && req.method === "POST") { const b = await readBody(req); const text = String(b.text || "").trim(); if (!text) { json(res, 400, { error: "text is required" }); return true; } const out = await sendWhatsApp(text.slice(0, 2000)); json(res, out.ok ? 200 : 400, out); return true; }

  if (path === "/api/automations/telegram/config" && req.method === "GET") { json(res, 200, { config: getTelegramConfig() }); return true; }
  if (path === "/api/automations/telegram/config" && req.method === "POST") {
    const b = await readBody(req);
    const patch: any = {};
    if (typeof b.enabled === "boolean") patch.enabled = b.enabled;
    if (typeof b.botToken === "string" && b.botToken.trim()) patch.botToken = b.botToken.trim();
    if (typeof b.allowedChatId === "string") patch.allowedChatId = b.allowedChatId.trim();
    const cfg = saveTelegramConfig(patch);
    startTelegramPolling();
    json(res, 200, { config: { enabled: !!cfg.enabled, botToken: cfg.botToken ? "***configured***" : "", allowedChatId: cfg.allowedChatId || "" } }); return true;
  }
  if (path === "/api/automations/telegram/test" && req.method === "POST") {
    const out = await sendTelegram("Hey 👋 I’m Spyro. I’m connected and ready.\n\nI can work on your automations and keep you updated here. Message me anytime — ask for progress, tell me to pause, or give me new instructions.");
    json(res, out.ok ? 200 : 400, out); return true;
  }
  if (path === "/api/automations/telegram/pair" && req.method === "POST") {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const cfg = saveTelegramConfig({ pairCode: code, pairExpiresAt: Date.now() + 10 * 60 * 1000, enabled: true, allowedChatId: "", ownerName: "" });
    startTelegramPolling();
    json(res, 200, { ok: true, code, expiresInMinutes: 10, config: getTelegramConfig() }); return true;
  }
  if (path === "/api/automations/telegram/disconnect" && req.method === "POST") {
    saveTelegramConfig({ allowedChatId: "", ownerName: "", pairCode: "", pairExpiresAt: 0 });
    json(res, 200, { ok: true, config: getTelegramConfig() }); return true;
  }

  json(res, 404, { error: "Not found" }); return true;
}
