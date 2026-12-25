import { describe, expect, test } from 'bun:test';
import { graphemeClusterStarts } from '../graphemeBreak';

describe('graphemeClusterStarts', () => {
  test('every printable ASCII character starts a cluster, excluding the end offset', () => {
    const offsets = Array.from({ length: 95 }, (_, i) => i);
    const text = offsets.map(i => String.fromCharCode(0x20 + i)).join('');
    expect(graphemeClusterStarts(text)).toEqual(offsets);
    expect(graphemeClusterStarts('')).toEqual([]);
  });

  test('appending and editing a printable line can change the preceding boundary', () => {
    expect(graphemeClusterStarts('code')).toEqual([0, 1, 2, 3]);
    expect(graphemeClusterStarts('code\u0301')).toEqual([0, 1, 2, 3]);
    expect(graphemeClusterStarts('codex')).toEqual([0, 1, 2, 3, 4]);
  });

  test('keeps CRLF and multi-code-point clusters intact between ASCII characters', () => {
    expect(graphemeClusterStarts('a\r\nb')).toEqual([0, 1, 3]);
    for (const cluster of ['\u4e2d', '😀', '👩‍💻', '🇨🇳']) {
      expect(graphemeClusterStarts(`a${cluster}b`)).toEqual([0, 1, 1 + cluster.length]);
    }
  });
});
