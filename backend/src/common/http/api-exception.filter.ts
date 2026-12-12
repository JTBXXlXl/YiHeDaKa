import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';
import type { RequestWithId } from './request-id.middleware';
import { redactSensitiveData, safeRequestPath } from '../logging/redaction';

interface ErrorBody {
  requestId: string;
  code: string;
  message: string;
  data: null;
  details?: unknown;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<RequestWithId>();
    const response = context.getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const body = this.toErrorBody(exception, status, request.requestId);

    const logContext = {
      requestId: request.requestId,
      method: request.method,
      path: safeRequestPath(request.originalUrl),
      status,
      errorCode: body.code,
      exceptionType: exception instanceof Error ? exception.name : 'UnknownError',
    };

    if (status >= 500) {
      const err = exception instanceof Error ? exception : undefined;
      // Nest Logger 绕过 pino 管道；此处必须本地脱敏，且不落 stack（防 token/密文进日志）。
      this.logger.error(
        redactSensitiveData({
          event: 'http_request_failed',
          ...logContext,
          message: err?.message,
        }),
      );
    } else {
      this.logger.warn(redactSensitiveData(logContext));
    }

    response.status(status).json(body);
  }

  private toErrorBody(exception: unknown, status: number, requestId: string): ErrorBody {
    if (exception instanceof AppException) {
      return {
        requestId,
        code: exception.code,
        message: exception.message,
        data: null,
        ...(exception.details === undefined ? {} : { details: exception.details }),
      };
    }

    if (exception instanceof HttpException) {
      const payload = exception.getResponse();
      const message = this.extractMessage(payload, exception.message);
      const details = typeof payload === 'object' ? payload : undefined;

      return {
        requestId,
        code: this.codeForStatus(status),
        message,
        data: null,
        ...(details === undefined ? {} : { details }),
      };
    }

    return {
      requestId,
      code: ErrorCode.INTERNAL_ERROR,
      message: '服务暂时不可用',
      data: null,
    };
  }

  private extractMessage(payload: string | object, fallback: string): string {
    if (typeof payload === 'string') return payload;
    if ('message' in payload) {
      const message = payload.message;
      if (Array.isArray(message)) return '请求参数校验失败';
      if (typeof message === 'string') return message;
    }
    return fallback;
  }

  private codeForStatus(status: number): string {
    const codes: Partial<Record<number, string>> = {
      [HttpStatus.BAD_REQUEST]: ErrorCode.BAD_REQUEST,
      [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHORIZED,
      [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
      [HttpStatus.NOT_FOUND]: ErrorCode.RESOURCE_NOT_FOUND,
      [HttpStatus.METHOD_NOT_ALLOWED]: ErrorCode.METHOD_NOT_ALLOWED,
      [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
      [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PAYLOAD_TOO_LARGE,
      [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
      [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
      [HttpStatus.SERVICE_UNAVAILABLE]: ErrorCode.SERVICE_UNAVAILABLE,
    };
    return codes[status] ?? (status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST);
  }
}
