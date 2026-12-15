import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildShareUrl,
  decodeSharedMaze,
  encodeSharedMaze,
  extractShareToken,
  formatVictoryShareText,
} from '../src/ui/share.ts';

describe('Shareable Maze URLs', () => {
  it('round-trips home, walls, gates, traps, levelId, and seed losslessly', () => {
    const payload = {
      levelId: 'level-12',
      seed: 42,
      maze: {
        homePos: { x: 7, y: 3 },
        edges: [
          { orientation: 'h' as const, x: 7, y: 2, kind: 'wall' as const },
          { orientation: 'h' as const, x: 6, y: 1, kind: 'gate' as const },
          { orientation: 'v' as const, x: 5, y: 2, kind: 'wall' as const },
        ],
        traps: [
          { x: 6, y: 2 },
          { x: 7, y: 2 },
          { x: 8, y: 2 },
        ],
      },
    };

    const token = encodeSharedMaze(payload);
    assert.ok(token.length > 0 && /^[A-Za-z0-9_-]+$/.test(token));

    const url = buildShareUrl('https://fotoetienne.github.io/wended/', payload);
    const extracted = extractShareToken({ hash: '#' + url.split('#')[1], search: '' });
    assert.equal(extracted, token);

    const decoded = decodeSharedMaze(token);
    assert.deepEqual(decoded, payload);
  });

  it('safely rejects malformed tokens and invalid coordinates', () => {
    assert.equal(decodeSharedMaze(''), null);
    assert.equal(decodeSharedMaze('not-valid-base64!!!'), null);
    assert.equal(decodeSharedMaze(Buffer.from('v2|7,10|level-1|1||').toString('base64url')), null);
    assert.equal(decodeSharedMaze(Buffer.from('v1|99,99|level-1|1||').toString('base64url')), null);
  });

  it('formats compact Wordle-style victory share summary', () => {
    const text = formatVictoryShareText({
      levelName: 'Level 12 — Blitzkrieg',
      durationSec: 24.14,
      survivors: 7,
      friendlyCount: 8,
      allowanceUsed: 18,
      allowanceMax: 60,
      enemyCasualties: 19,
    });
    assert.ok(text.includes('wended · Level 12 — Blitzkrieg'));
    assert.ok(text.includes('🟢🟢🟢🟢🟢🟢🟢⚫ 7/8'));
    assert.ok(text.includes('24.1s'));
    assert.ok(text.includes('18/60 allowance'));
    assert.ok(text.includes('19 defeated'));
  });
});
