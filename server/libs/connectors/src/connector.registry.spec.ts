import { ConnectorRegistry } from './connector.registry.js';

describe('ConnectorRegistry', () => {
  const registry = new ConnectorRegistry();

  it('finds the Discord connector by its service id', () => {
    expect(registry.get('discord').serviceId).toBe('discord');
  });

  it('returns the handler of a reaction', () => {
    expect(registry.getReaction('discord', 'send_message')).toBeTypeOf(
      'function',
    );
  });

  it('fails on an unknown service or reaction', () => {
    expect(() => registry.get('unknown')).toThrow(
      'No connector for the service unknown',
    );
    expect(() => registry.getReaction('discord', 'unknown')).toThrow(
      'The service discord has no reaction unknown',
    );
  });

  it('returns the poller of a polled action', () => {
    expect(registry.getPoller('timer', 'schedule')).toBeTypeOf('function');
    expect(() => registry.getPoller('discord', 'send_message')).toThrow(
      'The service discord has no polled action send_message',
    );
  });

  it('finds the pushed actions that listen to an event type', () => {
    expect(registry.listenersOf('discord', 'message_create')).toEqual([
      'new_message',
    ]);
    expect(registry.listenersOf('discord', 'voice_join')).toEqual([
      'voice_joined',
    ]);
    expect(registry.listenersOf('timer', 'message_create')).toEqual([]);
    expect(registry.getListener('discord', 'new_message').events).toEqual([
      'message_create',
    ]);
    expect(() => registry.getListener('timer', 'schedule')).toThrow(
      'The service timer has no pushed action schedule',
    );
    expect(registry.getPushSource('discord')).toMatchObject({
      kind: 'param',
      scopeParam: 'guildId',
    });
    expect(() => registry.getPushSource('timer')).toThrow(
      'The service timer pushes no events',
    );
  });

  it('finds an options provider, and nothing for an unknown id', () => {
    expect(registry.findOptions('discord', 'channels')).toBeTypeOf('function');
    expect(registry.findOptions('discord', 'toString')).toBeUndefined();
    expect(registry.findOptions('discord', 'nope')).toBeUndefined();
    expect(registry.findOptions('nope', 'channels')).toBeUndefined();
  });

  it('lists the polled actions', () => {
    expect(registry.polledActions()).toEqual([
      ['timer', 'schedule'],
      ['timer', 'every_n_minutes'],
    ]);
  });
});
