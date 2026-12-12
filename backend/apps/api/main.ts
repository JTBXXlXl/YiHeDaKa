import 'dotenv/config';
import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { text as textBody } from 'express';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../../src/app.module';
import { API_GLOBAL_PREFIX } from '../../src/common/http/api-paths';
import { createValidationPipe } from '../../src/common/http/validation.pipe';
import { configureOpenApi } from '../../src/common/openapi/openapi';
import { parseCorsOrigins, type EnvironmentVariables } from '../../src/config/environment';

process.env.TZ ??= 'Asia/Shanghai';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService<EnvironmentVariables, true>);
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  // 生产经 Nginx TLS 反代时信任一层 X-Forwarded-*
  const httpAdapter = app.getHttpAdapter();
  if (typeof httpAdapter.getInstance === 'function') {
    const instance = httpAdapter.getInstance() as { set?: (k: string, v: unknown) => void };
    instance.set?.('trust proxy', 1);
  }
  app.use(helmet());
  // WeChat may send callback JSON or XML with a non-JSON content type.
  // Parse only this authenticated endpoint as text, before Nest registers its body parsers.
  app.use('/api/v1/wechat/media-review-callback', textBody({ type: '*/*', limit: '32kb' }));
  app.enableCors({
    origin: parseCorsOrigins(config.get('API_CORS_ORIGINS', { infer: true })),
    credentials: true,
    allowedHeaders: ['content-type', 'authorization', 'idempotency-key', 'x-request-id'],
    exposedHeaders: ['x-request-id'],
  });
  app.useGlobalPipes(createValidationPipe());
  app.setGlobalPrefix(API_GLOBAL_PREFIX);
  configureOpenApi(app, config.get('PUBLIC_API_BASE_URL', { infer: true }));

  await app.listen(
    config.get('API_PORT', { infer: true }),
    config.get('APP_HOST', { infer: true }),
  );
}

void bootstrap();
