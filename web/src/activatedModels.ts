const STORAGE_KEY = "spyro.activated-models.v1";

type ActivatedModel = { provider: string; model: string };

function read(): ActivatedModel[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.provider === "string" && typeof item.model === "string") : [];
  } catch {
    return [];
  }
}

export function isModelActivated(provider: string, model: string): boolean {
  return read().some((item) => item.provider === provider && item.model === model);
}

export function getActivatedModels(): ActivatedModel[] {
  return read();
}

export function setModelActivated(provider: string, model: string, activated: boolean): void {
  const items = read().filter((item) => item.provider !== provider || item.model !== model);
  if (activated) items.push({ provider, model });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event("spyro-activated-models-changed"));
}
