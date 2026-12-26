import Redis, { Command } from 'ioredis';
import { TimeoutSafeRedis } from '../src/common/http/timeout-safe-redis';

describe('Redis command deadline cleanup', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Redis.prototype, 'sendCommand').mockImplementation((command) => {
      command.setTimeout(2000);
      return command.promise;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function clientAfterInitialization() {
    const client = new TimeoutSafeRedis({ lazyConnect: true });
    // Redis emits its initial status on nextTick. Complete that setup before
    // counting command deadlines; do not advance or discard timeout timers.
    jest.runAllTicks();
    expect(jest.getTimerCount()).toBe(0);
    return client;
  }

  it('clears the command timer immediately when a queue rejects before its deadline', async () => {
    const client = clientAfterInitialization();
    try {
      const command = new Command('PING', []);
      const result = client.sendCommand(command) as Promise<unknown>;
      expect(jest.getTimerCount()).toBe(1);
      command.reject(new Error('injected queue flush'));
      await expect(result).rejects.toThrow('injected queue flush');
      expect(jest.getTimerCount()).toBe(0);
      command.setTimeout(2000);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      client.disconnect();
    }
  });

  it('clears the timer on a successful response', async () => {
    const client = clientAfterInitialization();
    try {
      const command = new Command('PING', []);
      const result = client.sendCommand(command) as Promise<unknown>;
      command.resolve('PONG');
      await expect(result).resolves.toBe('PONG');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      client.disconnect();
    }
  });

  it('still rejects a silent command at the original two-second deadline', async () => {
    const client = clientAfterInitialization();
    try {
      const result = client.sendCommand(new Command('PING', [])) as Promise<unknown>;
      const rejected = expect(result).rejects.toThrow('Command timed out');
      await jest.advanceTimersByTimeAsync(1999);
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      await rejected;
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      client.disconnect();
    }
  });

  it('retains a single deadline when the same pending command is resent', async () => {
    const client = clientAfterInitialization();
    try {
      const command = new Command('PING', []);
      const result = client.sendCommand(command) as Promise<unknown>;
      client.sendCommand(command);
      expect(jest.getTimerCount()).toBe(1);
      command.reject(new Error('injected disconnect'));
      await expect(result).rejects.toThrow('injected disconnect');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      client.disconnect();
    }
  });
});
