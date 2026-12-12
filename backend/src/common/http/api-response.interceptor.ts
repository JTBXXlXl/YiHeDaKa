import { CallHandler, ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import type { RequestWithId } from './request-id.middleware';

export interface ApiSuccessResponse<T> {
  requestId: string;
  code: 'OK';
  message: 'success';
  data: T;
}

@Injectable()
export class ApiResponseInterceptor<T> implements NestInterceptor<T, ApiSuccessResponse<T> | T> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<T> | T> {
    const request = context.switchToHttp().getRequest<RequestWithId>();
    if (
      this.reflector.getAllAndOverride<boolean>('rawWechatCallbackResponse', [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return next.handle();

    return next.handle().pipe(
      map((data) => ({
        requestId: request.requestId,
        code: 'OK' as const,
        message: 'success' as const,
        data,
      })),
    );
  }
}
