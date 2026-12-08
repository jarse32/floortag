// Rücksprung nach der Anmeldung: nur Seiten derselben Adresse, nie die Anmeldeseite
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeReturn } from '../web/js/account.js';

const here = 'https://tag.floorballdashboard.app/anmelden.html';

test('Seiten derselben Adresse bleiben mit Suche und Anker', () => {
  assert.equal(safeReturn('https://tag.floorballdashboard.app/?spiel=58668&modus=analyse#ft=abc', here), '/?spiel=58668&modus=analyse#ft=abc');
  assert.equal(safeReturn('szenen.html?liga=2449', here), '/szenen.html?liga=2449');
});

test('Fremde Adressen und die Anmeldeseite selbst gehen nicht', () => {
  assert.equal(safeReturn('https://example.org/', here), null);
  assert.equal(safeReturn('//example.org/x', here), null);
  assert.equal(safeReturn('javascript:alert(1)', here), null);
  assert.equal(safeReturn('https://tag.floorballdashboard.app/anmelden.html#code=x', here), null);
  assert.equal(safeReturn('', here), null); // leer = die Anmeldeseite selbst
});
