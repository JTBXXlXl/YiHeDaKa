import type { Prisma } from '@prisma/client';

export interface DomainEvent<TPayload extends Prisma.InputJsonValue = Prisma.InputJsonValue> {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  version: number;
  payload: TPayload;
  requestId: string;
}

export interface QueuedDomainEvent {
  eventId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  version: number;
  payload: Prisma.JsonValue;
  requestId: string;
  occurredAt: string;
}
