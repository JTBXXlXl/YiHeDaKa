import { CanActivate, HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/** Permanently closed product entry points, including legacy clients. */
@Injectable()
export class RetiredFeatureGuard implements CanActivate {
  canActivate(): never {
    throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
  }
}
