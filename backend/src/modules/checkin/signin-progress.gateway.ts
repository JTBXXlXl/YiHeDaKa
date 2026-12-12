import { createHash } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Socket } from 'node:net';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AuthService } from '../auth/auth.service';
import { SigninProgressBus, type SigninProgressSignal } from './signin-progress.bus';
import { SigninProgressService } from './signin-progress.service';

interface Peer {
  socket: Socket;
  buffer: Buffer;
  token?: string;
  userId?: string;
  authenticating: boolean;
  sessions: Set<string>;
  lastPong: number;
  authTimer: NodeJS.Timeout;
}

const PATH = '/api/v1/ws/signin';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCESS_TOKEN = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/;

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  const header =
    length < 126
      ? Buffer.from([0x80 | opcode, length])
      : Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]);
  return Buffer.concat([header, payload]);
}

@Injectable()
export class SigninProgressGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SigninProgressGateway.name);
  private readonly peers = new Set<Peer>();
  private server?: Server;
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly auth: AuthService,
    private readonly progress: SigninProgressService,
    private readonly bus: SigninProgressBus,
  ) {}

  onModuleInit(): void {
    this.server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    this.server.on('upgrade', this.upgrade);
    this.heartbeat = setInterval(() => this.ping(), 30000);
    void this.bus
      .subscribe((signal) => void this.deliver(signal))
      .catch((error: unknown) =>
        this.logger.warn({
          event: 'signin_progress_subscribe_failed',
          errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
        }),
      );
  }

  onModuleDestroy(): void {
    this.server?.off('upgrade', this.upgrade);
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const peer of this.peers) peer.socket.destroy();
    this.peers.clear();
  }

  private readonly upgrade = (request: IncomingMessage, socket: Socket, head: Buffer): void => {
    if ((request.url ?? '').split('?', 1)[0] !== PATH) {
      socket.destroy();
      return;
    }
    const key = request.headers['sec-websocket-key'];
    if (
      request.method !== 'GET' ||
      request.headers.upgrade?.toLowerCase() !== 'websocket' ||
      !request.headers.connection?.toLowerCase().split(/[, ]+/).includes('upgrade') ||
      request.headers['sec-websocket-version'] !== '13' ||
      typeof key !== 'string' ||
      !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
      Buffer.from(key, 'base64').length !== 16 ||
      this.peers.size >= 1000
    ) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1')
      .update(key + GUID)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);
    const peer: Peer = {
      socket,
      buffer: Buffer.alloc(0),
      authenticating: false,
      sessions: new Set(),
      lastPong: Date.now(),
      authTimer: setTimeout(() => this.close(peer, 1008), 10000),
    };
    this.peers.add(peer);
    this.logger.log({ event: 'signin_ws_connection_count', activeConnections: this.peers.size });
    socket.on('data', (chunk: Buffer) => this.receive(peer, chunk));
    const cleanup = () => {
      clearTimeout(peer.authTimer);
      if (this.peers.delete(peer))
        this.logger.log({
          event: 'signin_ws_connection_count',
          activeConnections: this.peers.size,
        });
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
    if (head.length) this.receive(peer, head);
  };

  private receive(peer: Peer, chunk: Buffer): void {
    peer.buffer = Buffer.concat([peer.buffer, chunk]);
    if (peer.buffer.length > 8192) {
      this.close(peer, 1009);
      return;
    }
    while (peer.buffer.length >= 2) {
      const first = peer.buffer[0];
      const second = peer.buffer[1];
      const lengthCode = second & 0x7f;
      if (
        (first & 0x80) === 0 ||
        (first & 0x70) !== 0 ||
        (second & 0x80) === 0 ||
        lengthCode === 127
      ) {
        this.close(peer, 1002);
        return;
      }
      const extended = lengthCode === 126 ? 2 : 0;
      if (peer.buffer.length < 2 + extended) return;
      const length = extended ? peer.buffer.readUInt16BE(2) : lengthCode;
      if (length > 2048) {
        this.close(peer, 1009);
        return;
      }
      const start = 2 + extended + 4;
      if (peer.buffer.length < start + length) return;
      const mask = peer.buffer.subarray(2 + extended, start);
      const payload = Buffer.from(peer.buffer.subarray(start, start + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      peer.buffer = peer.buffer.subarray(start + length);
      const opcode = first & 0x0f;
      if (opcode & 0x08 && length > 125) {
        this.close(peer, 1002);
        return;
      }
      if (opcode === 0x8) {
        this.close(peer, 1000);
        return;
      }
      if (opcode === 0x9) {
        this.write(peer, frame(0x0a, payload));
        continue;
      }
      if (opcode === 0x0a) {
        peer.lastPong = Date.now();
        continue;
      }
      if (opcode !== 0x1) {
        this.close(peer, 1003);
        return;
      }
      const text = payload.toString('utf8');
      if (Buffer.from(text, 'utf8').length !== payload.length) {
        this.close(peer, 1007);
        return;
      }
      void this.message(peer, text);
    }
  }

  private async message(peer: Peer, text: string): Promise<void> {
    let body: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      body = value as Record<string, unknown>;
    } catch {
      this.error(peer, 'VALIDATION_FAILED');
      return;
    }
    if (body.type === 'auth') {
      if (
        peer.token ||
        peer.authenticating ||
        typeof body.token !== 'string' ||
        !ACCESS_TOKEN.test(body.token)
      ) {
        this.error(peer, 'SESSION_INVALID');
        this.close(peer, 1008);
        return;
      }
      peer.authenticating = true;
      try {
        const user = await this.auth.currentUser(body.token);
        peer.token = body.token;
        peer.userId = user.id;
        clearTimeout(peer.authTimer);
        this.send(peer, { type: 'authenticated' });
      } catch {
        this.error(peer, 'SESSION_INVALID');
        this.close(peer, 1008);
      } finally {
        peer.authenticating = false;
      }
      return;
    }
    if (!peer.userId || !peer.token) {
      this.error(peer, 'SESSION_INVALID');
      return;
    }
    if (
      body.type === 'unsubscribe' &&
      typeof body.sessionId === 'string' &&
      UUID.test(body.sessionId)
    ) {
      peer.sessions.delete(body.sessionId);
      this.send(peer, { type: 'unsubscribed', sessionId: body.sessionId });
      return;
    }
    if (
      body.type !== 'subscribe' ||
      typeof body.sessionId !== 'string' ||
      !UUID.test(body.sessionId) ||
      peer.sessions.size >= 20
    ) {
      this.error(peer, 'VALIDATION_FAILED');
      return;
    }
    let userId: string;
    try {
      userId = (await this.auth.currentUser(peer.token)).id;
    } catch {
      this.error(peer, 'SESSION_INVALID');
      peer.sessions.delete(body.sessionId);
      return;
    }
    try {
      const snapshot = await this.progress.progress(body.sessionId, userId);
      peer.sessions.add(body.sessionId);
      this.send(peer, { type: 'subscribed', sessionId: body.sessionId, data: snapshot });
    } catch {
      this.error(peer, 'RESOURCE_NOT_FOUND');
      peer.sessions.delete(body.sessionId);
    }
  }

  private async deliver(signal: SigninProgressSignal): Promise<void> {
    await Promise.allSettled(
      [...this.peers]
        .filter((peer) => peer.sessions.has(signal.sessionId))
        .map(async (peer) => {
          let userId: string;
          try {
            userId = (await this.auth.currentUser(peer.token!)).id;
          } catch {
            peer.sessions.delete(signal.sessionId);
            this.error(peer, 'SESSION_INVALID');
            return;
          }
          try {
            const snapshot = await this.progress.progress(signal.sessionId, userId);
            this.send(peer, {
              type: 'progress',
              sessionId: signal.sessionId,
              eventId: signal.eventId,
              data: snapshot,
            });
          } catch {
            peer.sessions.delete(signal.sessionId);
            this.error(peer, 'RESOURCE_NOT_FOUND');
          }
        }),
    );
  }

  private ping(): void {
    for (const peer of this.peers) {
      if (Date.now() - peer.lastPong > 60000) this.close(peer, 1001);
      else this.write(peer, frame(0x09, Buffer.alloc(0)));
    }
  }

  private error(peer: Peer, code: string): void {
    this.logger.warn({ event: 'signin_ws_error', code });
    this.send(peer, { type: 'error', code });
  }
  private send(peer: Peer, value: unknown): void {
    this.write(peer, frame(0x01, Buffer.from(JSON.stringify(value))));
  }
  private write(peer: Peer, data: Buffer): void {
    if (!peer.socket.destroyed && peer.socket.writable) peer.socket.write(data);
  }
  private close(peer: Peer, code: number): void {
    clearTimeout(peer.authTimer);
    if (this.peers.delete(peer))
      this.logger.log({ event: 'signin_ws_connection_count', activeConnections: this.peers.size });
    if (!peer.socket.destroyed) peer.socket.end(frame(0x08, Buffer.from([code >> 8, code & 255])));
  }
}
