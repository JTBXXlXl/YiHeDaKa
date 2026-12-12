import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { DomainEvent } from './outbox.types';

@Injectable()
export class OutboxService {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(event: DomainEvent, transaction?: Prisma.TransactionClient): Promise<string> {
    const client = transaction ?? this.prisma;
    const created = await client.outboxEvent.create({
      data: event,
      select: { id: true },
    });
    return created.id;
  }
}
