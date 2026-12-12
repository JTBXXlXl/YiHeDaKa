import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { redactSensitiveData } from '../../common/logging/redaction';

export interface WriteAuditLogInput {
  actorId?: string;
  action: string;
  targetType: string;
  targetId: string;
  requestId: string;
  ipAddress?: string;
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async write(input: WriteAuditLogInput, transaction?: Prisma.TransactionClient): Promise<void> {
    const client = transaction ?? this.prisma;
    await client.auditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        requestId: input.requestId,
        ipAddress: input.ipAddress,
        metadata:
          input.metadata === undefined
            ? undefined
            : (redactSensitiveData(input.metadata) as Prisma.InputJsonValue),
      },
    });
  }
}
