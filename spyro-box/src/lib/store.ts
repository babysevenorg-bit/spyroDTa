import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PreviewTarget } from './types';

const KEY = 'spyro-box.targets.v1';
const SERVER_KEY = 'spyro-box.serverBase.v1';

export async function loadTargets(): Promise<PreviewTarget[]> {
  try { const raw = await AsyncStorage.getItem(KEY); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
export async function saveTargets(targets: PreviewTarget[]) {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(targets.slice(0, 12))); } catch {}
}
export async function loadServerBase(): Promise<string> {
  try { return (await AsyncStorage.getItem(SERVER_KEY)) || ''; } catch { return ''; }
}
export async function saveServerBase(value: string) {
  try { await AsyncStorage.setItem(SERVER_KEY, value); } catch {}
}
