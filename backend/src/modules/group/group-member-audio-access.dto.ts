import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class GroupMemberAudioAccessPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() groupId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() submissionId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() fileId!: string;
}

export class GroupMemberAudioAccessDto {
  @ApiProperty({ format: 'uuid' }) fileId!: string;
  @ApiProperty() durationMs!: number;
  @ApiProperty({ description: '私有桶短期预览地址；不得持久化或写入日志' }) url!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: Date;
  @ApiProperty({ enum: ['PREVIEW'] }) mode!: 'PREVIEW';
}
