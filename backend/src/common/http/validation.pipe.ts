import { HttpStatus, ValidationPipe } from '@nestjs/common';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    stopAtFirstError: false,
    exceptionFactory: (errors) =>
      new AppException(
        ErrorCode.VALIDATION_FAILED,
        errors.some((error) => error.property === 'sizeBytes')
          ? '文件大小必须在 1 字节到 100 MiB 之间'
          : '请求参数校验失败',
        HttpStatus.BAD_REQUEST,
        {
          errors: errors.map((error) => ({
            field: error.property,
            constraints: Object.keys(error.constraints ?? {}).sort(),
          })),
        },
      ),
  });
}
