export type PreviewStatus = 'idle' | 'running' | 'stopped' | 'error';

export type PreviewTarget = {
  id: string;
  name: string;
  localUrl: string;
  lanUrl?: string | null;
  tunnelUrl?: string | null;
  port?: number | null;
  status?: PreviewStatus;
  updatedAt: number;
  serverBase?: string; // Spyro server base, e.g. http://192.168.1.10:8791
};

export type SpyroBoxStatus = {
  ok: boolean;
  port?: number;
  localUrl?: string;
  lanUrls?: string[];
  publicUrl?: string | null;
  reachable?: boolean;
  qrDataUrl?: string | null;
  qrImageUrl?: string | null;
  error?: string;
};
