import { applyDecorators, type Type } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiResponse,
  getSchemaPath,
  type ApiResponseOptions,
} from '@nestjs/swagger';
import { ApiErrorEnvelopeDto, ApiSuccessEnvelopeDto } from './api-envelope.dto';

export function ApiEnvelopeResponse(
  status: number,
  dataModel: Type<unknown>,
  description: string,
): MethodDecorator {
  return applyDecorators(
    ApiExtraModels(ApiSuccessEnvelopeDto, dataModel),
    ApiResponse({
      status,
      description,
      schema: {
        allOf: [
          { $ref: getSchemaPath(ApiSuccessEnvelopeDto) },
          { properties: { data: { $ref: getSchemaPath(dataModel) } } },
        ],
      },
    }),
  );
}

export function ApiErrorResponse(
  status: number,
  code: string,
  description: string,
): MethodDecorator {
  const options: ApiResponseOptions = {
    status,
    description,
    type: ApiErrorEnvelopeDto,
    example: {
      requestId: 'req_550e8400-e29b-41d4-a716-446655440000',
      code,
      message: description,
      data: null,
    },
  };
  return applyDecorators(ApiExtraModels(ApiErrorEnvelopeDto), ApiResponse(options));
}
