import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, Max, Min } from 'class-validator';

export enum SigninMemberFilter {
  ALL = 'ALL',
  SIGNED = 'SIGNED',
  UNSIGNED = 'UNSIGNED',
}

export class SigninMemberQueryDto {
  @ApiProperty({ required: false, default: 1 }) @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiProperty({ required: false, default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
  @ApiProperty({ required: false, enum: SigninMemberFilter, default: SigninMemberFilter.ALL })
  @IsEnum(SigninMemberFilter)
  status = SigninMemberFilter.ALL;
}

export class SigninProgressDto {
  @ApiProperty({ format: 'uuid' }) sessionId!: string;
  @ApiProperty({ enum: ['OPEN', 'CLOSED'] }) status!: string;
  @ApiProperty({ minimum: 0 }) expected!: number;
  @ApiProperty({ minimum: 0 }) signed!: number;
  @ApiProperty({ minimum: 0 }) unsigned!: number;
  @ApiProperty({ minimum: 0, maximum: 100 }) completionRate!: number;
  @ApiProperty({ format: 'date-time' }) updatedAt!: Date;
}

export class SigninMemberDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ nullable: true }) nickname!: string | null;
  @ApiProperty({ enum: ['SIGNED', 'UNSIGNED'] }) status!: string;
  @ApiProperty({ format: 'date-time', nullable: true }) signedAt!: Date | null;
  @ApiProperty({ enum: ['ONE_TAP', 'QR'], nullable: true }) source!: string | null;
}

export class SigninMembersPageDto {
  @ApiProperty({ type: [SigninMemberDto] }) items!: SigninMemberDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
