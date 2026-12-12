import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class ReminderSettingsDto {
  @ApiProperty()
  @IsBoolean()
  systemPushEnabled!: boolean;

  @ApiProperty()
  @IsBoolean()
  incompleteReminderEnabled!: boolean;
}

export class SubscriptionReceiptDto {
  @ApiProperty()
  @IsString()
  @Length(1, 100)
  templateId!: string;

  @ApiProperty({ enum: ['ACCEPT', 'REJECT', 'BAN'] })
  @IsIn(['ACCEPT', 'REJECT', 'BAN'])
  grantStatus!: 'ACCEPT' | 'REJECT' | 'BAN';
}

export class ReminderPreferenceDto {
  @ApiProperty()
  @IsBoolean()
  incompleteOptOut!: boolean;
}

export class ReminderActivityIdDto {
  @ApiProperty()
  @IsUUID()
  id!: string;
}

export class PersonalReminderRuleDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiProperty({ example: '19:30' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) remindTime!: string;
  @ApiProperty({ example: 'Asia/Shanghai' }) @IsString() @Length(1, 64) timezone!: string;
  @ApiPropertyOptional({
    type: [Number],
    description: 'ISO weekday 1=Monday; omit or empty for every day',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays?: number[];
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() skipWhenCompleted?: boolean;
}
