import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { resolveRequestId } from './request-id';
import type { AuthUserDto } from '../../modules/auth/auth.dto';

export type RequestWithId = Request & { requestId: string; authUser?: AuthUserDto };

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(request: RequestWithId, response: Response, next: NextFunction): void {
    request.requestId = resolveRequestId(request.requestId ?? request.header('x-request-id'));
    response.setHeader('x-request-id', request.requestId);
    next();
  }
}
