import 'dotenv/config';
import 'reflect-metadata';
import { Logger as NestLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLogger } from 'nestjs-pino';
import type { EnvironmentVariables } from '../../src/config/environment';
import { WorkerModule } from '../../src/worker.module';

process.env.TZ ??= 'Asia/Shanghai';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  const config = app.get(ConfigService<EnvironmentVariables, true>);
  app.useLogger(app.get(PinoLogger));
  app.enableShutdownHooks();
  NestLogger.log(
    { app: config.get('APP_NAME', { infer: true }), timezone: process.env.TZ },
    'WorkerBootstrap',
  );
}

void bootstrap();
