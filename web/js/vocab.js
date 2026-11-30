// ===== Open Floorball Vocabulary (https://github.com/jarse32/Open-Floorball-Vocabulary) =====
// Eingebunden als feste Release-Version in web/vocab/ (CC0), aktualisiert nur über scripts/update-vocabulary.sh.
// Zur Laufzeit wird nichts von GitHub geladen.
export const VOCAB_VERSION = '0.3.0';
export const VOCAB_URL = `vocab/floorball-goals-${VOCAB_VERSION}.json`;

let cache = null;
// Vokabular laden (einmal pro Seite)
export function loadVocabulary(fetchFn = fetch) {
  if (!cache) cache = fetchFn(VOCAB_URL).then(r => { if (!r.ok) throw new Error('Vokabular nicht gefunden.'); return r.json(); });
  return cache;
}
// Bezeichnung eines Begriffs, Profils oder einer Facette in der gewünschten Sprache (Rückfall Englisch, dann ID)
export function vocabLabel(vocab, id, lang = 'de') {
  const all = [...(vocab.concepts || []), ...(vocab.profiles || []), ...(vocab.facets || [])];
  const item = all.find(x => x.id === id);
  return item ? (item.label[lang] || item.label.en || id) : id;
}
