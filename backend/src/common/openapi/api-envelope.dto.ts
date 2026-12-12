import { ApiProperty } from '@nestjs/swagger';

export class ApiSuccessEnvelopeDto {
  @ApiProperty({ example: 'req_550e8400-e29b-41d4-a716-446655440000' })
  requestId!: string;

  @ApiProperty({ example: 'OK' })
  code!: 'OK';

  @ApiProperty({ example: 'success' })
  message!: 'success';

  @ApiProperty({ type: Object })
  data!: unknown;
}

export class ApiErrorEnvelopeDto {
  @ApiProperty({ example: 'req_550e8400-e29b-41d4-a716-446655440000' })
  requestId!: string;

  @ApiProperty({ example: 'VALIDATION_FAILED' })
  code!: string;

  @ApiProperty({ example: '请求参数校验失败' })
  message!: string;

  @ApiProperty({ type: Object, example: null, nullable: true })
  data!: null;

  @ApiProperty({ required: false, type: Object })
  details?: unknown;
}
