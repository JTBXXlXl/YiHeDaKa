import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { SummarySort } from '../statistics/summary.dto';
import {
  GroupCompletionStatsPeriod,
  GroupCompletionStatsScope,
} from '../statistics/group-completion-statistics.dto';

export enum ExportType {
  MEMBER = 'MEMBER',
  DATE = 'DATE',
  ACTIVITY = 'ACTIVITY',
  RECORD = 'RECORD',
  GROUP_COMPLETION = 'GROUP_COMPLETION',
}
export enum ExportField {
  NICKNAME = 'NICKNAME',
  PHONE_MASKED = 'PHONE_MASKED',
  COMPLETED_DAYS = 'COMPLETED_DAYS',
  SUBMISSION_COUNT = 'SUBMISSION_COUNT',
  COMPLETION_RATE = 'COMPLETION_RATE',
  MAX_STREAK = 'MAX_STREAK',
  FIRST_SUBMITTED_AT = 'FIRST_SUBMITTED_AT',
  LAST_SUBMITTED_AT = 'LAST_SUBMITTED_AT',
  ATTACHMENT_COUNT = 'ATTACHMENT_COUNT',
  DATE = 'DATE',
  REQUIRED_MEMBERS = 'REQUIRED_MEMBERS',
  COMPLETED_MEMBERS = 'COMPLETED_MEMBERS',
  INCOMPLETE_MEMBERS = 'INCOMPLETE_MEMBERS',
  ACTIVITY_TITLE = 'ACTIVITY_TITLE',
  PARTICIPANT_COUNT = 'PARTICIPANT_COUNT',
  REQUIRED_DAYS = 'REQUIRED_DAYS',
  COMPLETED_STATUS = 'COMPLETED_STATUS',
  SUBMITTED_AT = 'SUBMITTED_AT',
  TEXT_SUMMARY = 'TEXT_SUMMARY',
  TITLE = 'TITLE',
  FILE_COUNT = 'FILE_COUNT',
  FROM = 'FROM',
  TO = 'TO',
  MEMBER_COUNT = 'MEMBER_COUNT',
  REQUIRED_MEMBER_DAYS = 'REQUIRED_MEMBER_DAYS',
  COMPLETED_MEMBER_DAYS = 'COMPLETED_MEMBER_DAYS',
  VALID_SUBMISSION_COUNT = 'VALID_SUBMISSION_COUNT',
  ELIGIBLE_SUBMISSION_COUNT = 'ELIGIBLE_SUBMISSION_COUNT',
}

/** Excel 表头中文名；与小程序导出字段选项文案对齐。 */
export function exportFieldHeader(field: ExportField, exportType?: ExportType): string {
  if (field === ExportField.DATE) return exportType === ExportType.RECORD ? '业务日期' : '日期';
  if (field === ExportField.COMPLETED_DAYS)
    return exportType === ExportType.ACTIVITY ? '完成日' : '完成天数';
  const labels: Record<ExportField, string> = {
    [ExportField.NICKNAME]: '昵称',
    [ExportField.PHONE_MASKED]: '脱敏手机号',
    [ExportField.COMPLETED_DAYS]: '完成天数',
    [ExportField.SUBMISSION_COUNT]: '提交次数',
    [ExportField.COMPLETION_RATE]: '完成率',
    [ExportField.MAX_STREAK]: '最长连续',
    [ExportField.FIRST_SUBMITTED_AT]: '首次提交',
    [ExportField.LAST_SUBMITTED_AT]: '末次提交',
    [ExportField.ATTACHMENT_COUNT]: '附件数',
    [ExportField.DATE]: '日期',
    [ExportField.REQUIRED_MEMBERS]: '应完成人数',
    [ExportField.COMPLETED_MEMBERS]: '已完成人数',
    [ExportField.INCOMPLETE_MEMBERS]: '未完成人数',
    [ExportField.ACTIVITY_TITLE]: '活动名称',
    [ExportField.PARTICIPANT_COUNT]: '参与人数',
    [ExportField.REQUIRED_DAYS]: '应完成日',
    [ExportField.COMPLETED_STATUS]: '完成状态',
    [ExportField.SUBMITTED_AT]: '提交时间',
    [ExportField.TEXT_SUMMARY]: '正文摘要',
    [ExportField.TITLE]: '打卡标题',
    [ExportField.FILE_COUNT]: '附件数',
    [ExportField.FROM]: '开始日期',
    [ExportField.TO]: '结束日期',
    [ExportField.MEMBER_COUNT]: '成员数',
    [ExportField.REQUIRED_MEMBER_DAYS]: '应完成成员日',
    [ExportField.COMPLETED_MEMBER_DAYS]: '已完成成员日',
    [ExportField.VALID_SUBMISSION_COUNT]: '有效提交次数',
    [ExportField.ELIGIBLE_SUBMISSION_COUNT]: '入榜提交次数',
  };
  return labels[field];
}
export class CreateExportDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() activityId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional({ enum: GroupCompletionStatsScope })
  @IsOptional()
  @IsEnum(GroupCompletionStatsScope)
  scopeType?: GroupCompletionStatsScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() scopeId?: string;
  @ApiPropertyOptional({ enum: GroupCompletionStatsPeriod })
  @IsOptional()
  @IsEnum(GroupCompletionStatsPeriod)
  periodType?: GroupCompletionStatsPeriod;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiProperty({ enum: ExportType }) @IsEnum(ExportType) exportType!: ExportType;
  @ApiProperty({ example: '2026-11-01' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @ApiProperty({ example: '2026-11-30' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
  @ApiProperty({ enum: ExportField, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsEnum(ExportField, { each: true })
  fields!: ExportField[];
  @ApiPropertyOptional({ enum: SummarySort }) @IsOptional() @IsEnum(SummarySort) sort?: SummarySort;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() memberId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : value,
  )
  @IsBoolean()
  incompleteOnly?: boolean;
  @ApiPropertyOptional({ description: '请求脱敏手机号时必须由用户二次确认' })
  @IsOptional()
  @IsBoolean()
  sensitiveConfirmed?: boolean;
}
export class ExportIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class ExportPageQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;
  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}
export class ExportJobDto {
  @ApiProperty() id!: string;
  @ApiProperty() status!: string;
  @ApiProperty() progress!: number;
  @ApiProperty({ nullable: true }) rowCount!: number | null;
  @ApiProperty({ nullable: true }) expiresAt!: Date | null;
  @ApiProperty({ nullable: true }) errorCode!: string | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ nullable: true }) finishedAt!: Date | null;
}
export class ExportListDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: [ExportJobDto] }) items!: ExportJobDto[];
}
export class ExportDownloadDto {
  @ApiProperty() url!: string;
  @ApiProperty() expiresAt!: Date;
}
