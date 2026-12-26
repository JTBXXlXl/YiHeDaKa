import Redis, { type Command } from 'ioredis';

/** ioredis 5.8.2 clears command deadlines on resolve, but not on queue rejection.
 * Own those deadlines through the public command hook so both outcomes release
 * their timers; leave network recovery, retry limits and command results intact.
 */
export class TimeoutSafeRedis extends Redis {
  private readonly timedCommands = new WeakSet<Command>();

  override sendCommand(
    ...args: Parameters<Redis['sendCommand']>
  ): ReturnType<Redis['sendCommand']> {
    const [command] = args;
    if (!this.timedCommands.has(command)) {
      this.timedCommands.add(command);
      let timer: NodeJS.Timeout | undefined;
      let settled = false;
      const finish = () => {
        settled = true;
        if (timer) clearTimeout(timer);
        timer = undefined;
      };
      command.setTimeout = (ms: number) => {
        if (settled || timer) return;
        timer = setTimeout(() => {
          timer = undefined;
          command.reject(new Error('Command timed out'));
        }, ms);
      };
      // Handle both branches directly: an ignored finally() promise would create
      // an unhandled rejection when the network queue fails.
      void command.promise.then(finish, finish);
    }
    return super.sendCommand(...args);
  }
}
