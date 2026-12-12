import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ErrorCode } from '../common/errors/error-codes';
import { miniProgramApiPath } from '../common/http/api-paths';
import { ApiEnvelopeResponse, ApiErrorResponse } from '../common/openapi/api-response.decorators';
import { PrismaService } from '../database/prisma.service';
import { RedisHealthService } from './redis-health.service';

class HealthLiveDataDto {
  @ApiProperty({ example: 'ok' })
  status!: 'ok';

  @ApiProperty({ format: 'date-time', example: '2026-11-13T06:00:00.000Z' })
  timestamp!: string;
}

class HealthReadyDataDto {
  @ApiProperty({ example: 'ready' })
  status!: 'ready';

  @ApiProperty({ example: { postgres: 'up', redis: 'up' } })
  dependencies!: Record<string, 'up'>;
}

@ApiTags('health')
@SkipThrottle({ default: true, session: true })
@Controller(miniProgramApiPath('health'))
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisHealthService,
  ) {}

  @Get('live')
  @ApiOperation({ summary: '进程存活检查' })
  @ApiEnvelopeResponse(200, HealthLiveDataDto, '进程存活')
  live(): { status: 'ok'; timestamp: string } {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Get('ready')
  @ApiOperation({ summary: 'PostgreSQL 与 Redis 就绪检查' })
  @ApiEnvelopeResponse(200, HealthReadyDataDto, '依赖服务就绪')
  @ApiErrorResponse(503, ErrorCode.SERVICE_UNAVAILABLE, '依赖服务尚未就绪')
  async ready(): Promise<{ status: 'ready'; dependencies: Record<string, 'up'> }> {
    try {
      await Promise.all([this.prisma.isHealthy(), this.redis.ping()]);
      return { status: 'ready', dependencies: { postgres: 'up', redis: 'up' } };
    } catch {
      throw new ServiceUnavailableException('依赖服务尚未就绪');
    }
  }
}
