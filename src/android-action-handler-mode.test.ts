import { describe, expect, test } from 'bun:test';

import { getMediaSessionMethodRtype } from './android-action-handler-mode';

describe('android-action-handler-mode', () => {
  test('detects listener path when setActionHandlerListener is promise', () => {
    const headers = [
      {
        name: 'MediaSession',
        methods: [
          { name: 'setActionHandler', rtype: 'callback' as const },
          { name: 'setActionHandlerListener', rtype: 'promise' as const },
        ],
      },
    ];
    expect(getMediaSessionMethodRtype('setActionHandlerListener', headers)).toBe('promise');
    expect(getMediaSessionMethodRtype('setActionHandler', headers)).toBe('callback');
  });

  test('detects callback-only legacy native headers', () => {
    const headers = [
      {
        name: 'MediaSession',
        methods: [{ name: 'setActionHandler', rtype: 'callback' as const }],
      },
    ];
    expect(getMediaSessionMethodRtype('setActionHandlerListener', headers)).toBeUndefined();
    expect(getMediaSessionMethodRtype('setActionHandler', headers)).toBe('callback');
  });
});
