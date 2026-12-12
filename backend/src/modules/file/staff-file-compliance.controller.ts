import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, Length, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { FileReviewService } from './file-review.service';
import { staffApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { ErrorCode } from '../../common/errors/error-codes';
import { AccessGuard } from '../auth/access.guard';
import { MODERATION_ROLES } from '../platform/platform-role.constants';
import { PlatformRoleService } from '../platform/platform-role.service';
import { FileIdDto } from './file.dto';
import { FileCleanupService } from './file-cleanup.service';

class ComplianceDeleteDto {
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString()
  @Length(5, 500)
  reason!: string;
}

class ReviewFileDto {
  @ApiProperty({ enum: ['PASSED', 'REJECTED'] })
  @IsIn(['PASSED', 'REJECTED'])
  decision!: 'PASSED' | 'REJECTED';
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString()
  @Length(5, 500)
  reason!: string;
}
class ReviewPageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

class FileDeletionJobDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() status!: string;
}

@ApiTags('staff-files')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(staffApiPath('files'))
export class StaffFileComplianceController {
  constructor(
    private readonly cleanup: FileCleanupService,
    private readonly roles: PlatformRoleService,
    private readonly reviews: FileReviewService,
  ) {}

  @Get('pending')
  @ApiOperation({ summary: '授权审核人员查看待审文件，按上传时间排序' })
  pending(@Query() query: ReviewPageDto, @Req() request: RequestWithId) {
    return this.reviews.pending(request.authUser!.id, query.page, query.pageSize);
  }

  @Post(':id/review-access')
  @HttpCode(200)
  @ApiOperation({ summary: '审核专用：记录审计并签发 60 秒预览/下载地址' })
  reviewAccess(@Param() params: FileIdDto, @Req() request: RequestWithId) {
    return this.reviews.access(request.authUser!.id, params.id, request.requestId);
  }

  @Post(':id/review')
  @HttpCode(200)
  @ApiOperation({ summary: '人工审核通过或拒绝，禁止审核本人文件' })
  review(@Param() params: FileIdDto, @Body() body: ReviewFileDto, @Req() request: RequestWithId) {
    return this.reviews.review(
      request.authUser!.id,
      params.id,
      body.decision,
      body.reason,
      request.requestId,
    );
  }

  @Post(':id/compliance-delete')
  @HttpCode(200)
  @ApiOperation({ summary: '平台合规删除文件（微信会话）' })
  @ApiEnvelopeResponse(200, FileDeletionJobDto, '删除任务')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '文件不存在')
  async delete(
    @Param() params: FileIdDto,
    @Body() body: ComplianceDeleteDto,
    @Req() request: RequestWithId,
  ) {
    await this.roles.requireAny(request.authUser!.id, MODERATION_ROLES, '无合规处置权限');
    return this.cleanup.requestCompliance(
      params.id,
      { userId: request.authUser!.id },
      body.reason,
      request.requestId,
    );
  }
}
