// ===== Community-Ebene: Zugriff auf api/community.php =====
// Lesen geht ohne Anmeldung; Veröffentlichen und Zurückziehen nur angemeldet. Gefiltert wird vor dem Senden
// (communityLayer) und noch einmal im Server. Wer veröffentlicht hat, liefert der Server nie aus („mine“ nur für einen selbst).
import { communityLayer, fromCommunity } from './community.js';

const API = 'api/community.php';
async function api(method, body, query = '') {
  const r = await fetch(API + query, {
    method, credentials: 'same-origin', cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, d };
}
const fail = (status, d) => { throw new Error(d.error || `Fehler ${status}`); };

// Alle Ebenen eines Videos, vollständigste zuerst
export async function fetchCommunityList(video) {
  const { status, d } = await api('GET', null, `?video=${encodeURIComponent(video)}`);
  if (status !== 200) fail(status, d);
  return d.layers || [];
}
// Beste Ebene je Spiel: Map Spiel-ID → Kurzform (höchstens 100 Spiele pro Anfrage)
export async function fetchCommunityBest(gameIds) {
  const map = new Map(), ids = [...new Set(gameIds.map(Number).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 100) {
    const { status, d } = await api('GET', null, `?spiele=${ids.slice(i, i + 100).join(',')}`);
    if (status !== 200) fail(status, d);
    for (const [g, l] of Object.entries(d.games || {})) map.set(Number(g), l);
  }
  return map;
}
// Eine Ebene mit Daten als Tag-Ebene für den Zustand; null wenn es sie nicht (mehr) gibt
export async function fetchCommunityLayer(id, version = null) {
  const { status, d } = await api('GET', null, `?id=${encodeURIComponent(id)}${version ? `&version=${version}` : ''}`);
  if (status === 404) return null;
  if (status !== 200) fail(status, d);
  return { ...d, tagLayer: fromCommunity(d.data) };
}
// Eigene Ebene eines Videos (oder null); null auch ohne Anmeldung
export async function fetchMyCommunity(video) {
  const { status, d } = await api('GET', null, `?eigene=1&video=${encodeURIComponent(video)}`);
  if (status === 401) return null;
  if (status !== 200) fail(status, d);
  return d.layer || null;
}
export async function publishCommunity(video, gameId, tagLayer) {
  const { status, d } = await api('POST', { action: 'publish', video, game_id: Number(gameId), data: communityLayer(tagLayer) });
  if (status !== 200) fail(status, d);
  return d;
}
export async function withdrawCommunity(video) {
  const { status, d } = await api('POST', { action: 'withdraw', video });
  if (status !== 200) fail(status, d);
  return d.withdrawn;
}
export async function reportCommunity({ id, version, reason, text, contact }) {
  const { status, d } = await api('POST', { action: 'report', id: Number(id), version: Number(version) || 0, reason, text, contact: contact || null });
  if (status !== 200) fail(status, d);
  return true;
}
