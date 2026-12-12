import { Body, Controller, Module, Post } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { ErrorCode } from '../src/common/errors/error-codes';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX, miniProgramApiPath } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { ApiErrorResponse } from '../src/common/openapi/api-response.decorators';
import type { NextFunction, Response } from 'express';

class ContractRequestDto {
  @IsString()
  @Length(2, 20)
  name!: string;
}

@Controller(miniProgramApiPath('contract-tests'))
class MiniProgramContractController {
  @Post()
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '请求参数校验失败')
  create(@Body() body: ContractRequestDto): ContractRequestDto {
    return body;
  }
}

@Module({
  controllers: [MiniProgramContractController],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class ContractTestModule {}

describe('API 公共契约', () => {
  it('统一成功响应，并保持合法的调用方 requestId', async () => {
    const app = await createTestApp();
    try {
      const response = await fetch(`${await app.getUrl()}/api/v1/contract-tests`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-request-id': 'client_contract_123',
        },
        body: JSON.stringify({ name: '学习' }),
      });
      const body = (await response.json()) as Record<string, unknown>;

      expect(response.status).toBe(201);
      expect(response.headers.get('x-request-id')).toBe('client_contract_123');
      expect(body).toEqual({
        requestId: 'client_contract_123',
        code: 'OK',
        message: 'success',
        data: { name: '学习' },
      });
    } finally {
      await app.close();
    }
  });

  it('DTO 错误返回稳定错误码、字段约束和服务端 requestId', async () => {
    const app = await createTestApp();
    try {
      const response = await fetch(`${await app.getUrl()}/api/v1/contract-tests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': 'bad' },
        body: JSON.stringify({ name: '', unexpected: true }),
      });
      const body = (await response.json()) as {
        requestId: string;
        code: string;
        data: unknown;
        details: { errors: Array<{ field: string; constraints: string[] }> };
      };

      expect(response.status).toBe(400);
      expect(body.requestId).toMatch(/^req_[0-9a-f-]{36}$/);
      expect(response.headers.get('x-request-id')).toBe(body.requestId);
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.data).toBeNull();
      expect(body.details.errors).toEqual(
        expect.arrayContaining([
          { field: 'name', constraints: ['isLength'] },
          { field: 'unexpected', constraints: ['whitelistValidation'] },
        ]),
      );
    } finally {
      await app.close();
    }
  });

  it('未知资源也使用统一错误响应且不产生动态错误码', async () => {
    const app = await createTestApp();
    try {
      const response = await fetch(`${await app.getUrl()}/api/v1/not-found`);
      const body = (await response.json()) as { requestId: string; code: string; data: unknown };

      expect(response.status).toBe(404);
      expect(body.requestId).toMatch(/^req_[0-9a-f-]{36}$/);
      expect(body.code).toBe('RESOURCE_NOT_FOUND');
      expect(body.data).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('OpenAPI 仅输出小程序/staff 统一文档（无密码 admin 后台）', async () => {
    const app = await NestFactory.create(ContractTestModule, { logger: false });
    try {
      app.setGlobalPrefix(API_GLOBAL_PREFIX);
      await app.init();
      const completeDocument = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().setTitle('contract').setVersion('1').build(),
      );
      expect(Object.keys(completeDocument.paths)).toEqual(['/api/v1/contract-tests']);
      expect(Object.keys(completeDocument.paths).some((p) => p.includes('/api/admin/'))).toBe(
        false,
      );
    } finally {
      await app.close();
    }
  });
});

async function createTestApp() {
  const app = await NestFactory.create(ContractTestModule, { logger: false });
  const requestIdMiddleware = new RequestIdMiddleware();
  app.use((request: RequestWithId, response: Response, next: NextFunction) =>
    requestIdMiddleware.use(request, response, next),
  );
  app.useGlobalPipes(createValidationPipe());
  app.setGlobalPrefix(API_GLOBAL_PREFIX);
  await app.listen(0, '127.0.0.1');
  return app;
}
