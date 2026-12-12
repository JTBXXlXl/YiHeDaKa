import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class WechatPhoneCodeDto {
  @ApiProperty({ description: 'getPhoneNumber 返回的一次性动态 code' })
  @IsString()
  @Length(8, 512)
  @Matches(/^[A-Za-z0-9._-]+$/)
  code!: string;
}

export class ReplacePhoneBindingDto extends WechatPhoneCodeDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UnbindPhoneDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PhoneBindingDto {
  @ApiProperty()
  bound!: boolean;

  @ApiPropertyOptional({ example: '+86 138****8000' })
  maskedPhone?: string;

  @ApiPropertyOptional({ example: '2026-11-13T08:00:00.000Z' })
  boundAt?: string;
}
