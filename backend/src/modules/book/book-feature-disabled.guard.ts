import { CanActivate, HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

/** M8: book content has no complete WeChat safety review path this release. */
@Injectable()
export class BookFeatureDisabledGuard implements CanActivate {
  canActivate(): boolean {
    throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
  }
}
