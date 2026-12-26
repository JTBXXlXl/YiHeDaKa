import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { AuthService } from '../src/modules/auth/auth.service';
import {
  SigninProgressBus,
  type SigninProgressSignal,
} from '../src/modules/checkin/signin-progress.bus';
import { SigninProgressGateway } from '../src/modules/checkin/signin-progress.gateway';
import { SigninProgressService } from '../src/modules/checkin/signin-progress.service';

const ownerId = randomUUID();
const otherId = randomUUID();
const sessionId = randomUUID();
const ownerToken = `${ownerId}.${'a'.repeat(43)}`;
const otherToken = `${otherId}.${'b'.repeat(43)}`;
let signalListener: (signal: SigninProgressSignal) => void;
let signed = 0;
let ownerRevoked = false;
const auth = {
  currentUser: jest.fn((token: string) => {
    if (token === ownerToken && !ownerRevoked)
      return Promise.resolve({ id: ownerId, status: 'ACTIVE' });
    if (token === otherToken) return Promise.resolve({ id: otherId, status: 'ACTIVE' });
    return Promise.reject(new Error('invalid'));
  }),
};
const progress = {
  progress: jest.fn((id: string, userId: string) => {
    if (id !== sessionId || userId !== ownerId)
      return Promise.reject(new AppException(ErrorCode.RESOURCE_NOT_FOUND, 'hidden', 404));
    return Promise.resolve({
      sessionId: id,
      status: 'OPEN',
      expected: 2,
      signed,
      unsigned: 2 - signed,
      completionRate: signed * 50,
      updatedAt: new Date(),
    });
  }),
};
const bus = {
  subscribe: jest.fn((listener: (signal: SigninProgressSignal) => void) => {
    signalListener = listener;
    return Promise.resolve();
  }),
};

@Module({
  providers: [
    SigninProgressGateway,
    { provide: AuthService, useValue: auth },
    { provide: SigninProgressService, useValue: progress },
    { provide: SigninProgressBus, useValue: bus },
  ],
})
class TestModule {}

function nextMessage(socket: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('websocket message timeout')), 3000);
    socket.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(event.data)) as Record<string, unknown>);
      },
      { once: true },
    );
  });
}

async function connect(url: string): Promise<WebSocket> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', () => reject(new Error('websocket open failed')), {
      once: true,
    });
  });
  return socket;
}

describe('historical unmounted compatibility: M4-BE-07 authenticated WebSocket progress', () => {
  let url: string;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = (await app.getUrl()).replace(/^http/, 'ws') + '/api/v1/ws/signin';
    close = () => app.close();
  });
  afterAll(async () => close());

  it('authenticates, filters organizers, pushes updates and restores snapshot on reconnect', async () => {
    const owner = await connect(url);
    let message = nextMessage(owner);
    owner.send(JSON.stringify({ type: 'auth', token: ownerToken }));
    expect(await message).toMatchObject({ type: 'authenticated' });
    message = nextMessage(owner);
    owner.send(JSON.stringify({ type: 'subscribe', sessionId }));
    expect(await message).toMatchObject({
      type: 'subscribed',
      sessionId,
      data: { expected: 2, signed: 0 },
    });
    const other = await connect(url);
    message = nextMessage(other);
    other.send(JSON.stringify({ type: 'auth', token: otherToken }));
    await message;
    message = nextMessage(other);
    other.send(JSON.stringify({ type: 'subscribe', sessionId }));
    expect(await message).toMatchObject({ type: 'error', code: 'RESOURCE_NOT_FOUND' });
    signed = 1;
    message = nextMessage(owner);
    signalListener({ eventId: randomUUID(), sessionId });
    expect(await message).toMatchObject({
      type: 'progress',
      sessionId,
      data: { signed: 1, unsigned: 1 },
    });
    owner.close();
    other.close();
    // A database change can outlive a lost WS signal; subscription must fetch a fresh snapshot.
    signed = 2;
    const reconnect = await connect(url);
    message = nextMessage(reconnect);
    reconnect.send(JSON.stringify({ type: 'auth', token: ownerToken }));
    await message;
    message = nextMessage(reconnect);
    reconnect.send(JSON.stringify({ type: 'subscribe', sessionId }));
    expect(await message).toMatchObject({ type: 'subscribed', data: { signed: 2, unsigned: 0 } });
    reconnect.close();
  });

  it('rejects an unauthenticated subscription', async () => {
    const socket = await connect(url);
    const message = nextMessage(socket);
    socket.send(JSON.stringify({ type: 'subscribe', sessionId }));
    expect(await message).toMatchObject({ type: 'error', code: 'SESSION_INVALID' });
    socket.close();
  });

  it('revokes a subscribed socket before the next push', async () => {
    const socket = await connect(url);
    let message = nextMessage(socket);
    socket.send(JSON.stringify({ type: 'auth', token: ownerToken }));
    await message;
    message = nextMessage(socket);
    socket.send(JSON.stringify({ type: 'subscribe', sessionId }));
    await message;
    ownerRevoked = true;
    message = nextMessage(socket);
    signalListener({ eventId: randomUUID(), sessionId });
    expect(await message).toMatchObject({ type: 'error', code: 'SESSION_INVALID' });
    ownerRevoked = false;
    socket.close();
  });
});
