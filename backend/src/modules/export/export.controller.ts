import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { StorageGateway } from '../file/storage.gateway';
import {
  CreateExportDto,
  ExportDownloadDto,
  ExportIdDto,
  ExportJobDto,
  ExportListDto,
  ExportPageQueryDto,
} from './export.dto';
import { ExportService } from './export.service';

@ApiTags('export-jobs')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('export-jobs'))
export class ExportController {
  constructor(private readonly exports: ExportService) {}
  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '创建异步 XLSX 导出任务' })
  @ApiEnvelopeResponse(201, ExportJobDto, '导出任务')
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '导出类型、范围、字段或幂等键无效')
  @ApiErrorResponse(403, ErrorCode.FORBIDDEN, '脱敏手机号未确认或无独立权限')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '导出对象不存在或无权限')
  @ApiErrorResponse(409, ErrorCode.CONFLICT, '幂等键与原请求不一致')
  create(
    @Body() body: CreateExportDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.exports.create(req.authUser!.id, body, key, req.requestId);
  }
  @Get()
  @ApiEnvelopeResponse(200, ExportListDto, '本人导出任务')
  list(@Query() query: ExportPageQueryDto, @Req() req: RequestWithId) {
    return this.exports.list(req.authUser!.id, query.page, query.pageSize);
  }
  @Get(':id')
  @ApiEnvelopeResponse(200, ExportJobDto, '任务进度')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '任务不存在或无权限')
  get(@Param() params: ExportIdDto, @Req() req: RequestWithId) {
    return this.exports.get(req.authUser!.id, params.id);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiEnvelopeResponse(200, ExportJobDto, '取消任务')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '任务不存在或无权限')
  @ApiErrorResponse(409, ErrorCode.CONFLICT, '任务已进入不可取消状态')
  cancel(@Param() params: ExportIdDto, @Req() req: RequestWithId) {
    return this.exports.cancel(req.authUser!.id, params.id, req.requestId);
  }
  @Get(':id/download-url')
  @ApiEnvelopeResponse(200, ExportDownloadDto, '60 秒下载地址')
  @ApiErrorResponse(403, ErrorCode.FORBIDDEN, '敏感字段权限已撤销')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '任务或导出范围不存在/无权限')
  @ApiErrorResponse(409, ErrorCode.CONFLICT, '文件未生成或已过期')
  download(@Param() params: ExportIdDto, @Req() req: RequestWithId) {
    return this.exports.download(req.authUser!.id, params.id, req.requestId);
  }
}

@ApiTags('export-jobs')
@Controller(miniProgramApiPath('export-jobs/local'))
export class LocalExportController {
  constructor(private readonly storage: StorageGateway) {}
  @Get(':id')
  async download(
    @Param() params: ExportIdDto,
    @Query('token') token: string | undefined,
    @Res() response: Response,
  ) {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', 404);
    const object = await this.storage.readLocalStream(params.id, token);
    if (!object) throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', 404);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', object.mimeType);
    response.setHeader('Content-Disposition', 'attachment; filename="easyhe-export.xlsx"');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Length', String(object.size));
    object.stream.on('error', () => response.destroy());
    object.stream.pipe(response);
  }
}
