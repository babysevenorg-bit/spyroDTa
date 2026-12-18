import type { SpyroBoxStatus } from './types';

async function json<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `Request failed (${res.status})`);
  return data as T;
}

export async function getStatus(serverBase: string, urlOrPort: string): Promise<SpyroBoxStatus> {
  const u = new URL('/api/spyro-box/status', serverBase);
  u.searchParams.set('url', urlOrPort);
  return json(await fetch(u.toString()));
}

export async function startTunnel(serverBase: string, urlOrPort: string): Promise<SpyroBoxStatus & { publicUrl?: string }> {
  return json(await fetch(new URL('/api/spyro-box/start', serverBase).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: urlOrPort, allowInternetTunnel: true }),
  }));
}

export async function stopTunnel(serverBase: string, urlOrPort: string): Promise<{ ok: boolean }> {
  return json(await fetch(new URL('/api/spyro-box/stop', serverBase).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: urlOrPort }),
  }));
}

export async function getServerStatus(serverBase: string): Promise<any> {
  const r = await fetch(new URL('/api/max/status', serverBase).toString());
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as any)?.error || `Server returned ${r.status}`);
  return data;
}

export async function getPhonePair(serverBase: string): Promise<any> {
  return json(await fetch(new URL('/api/phone/pair', serverBase).toString()));
}
