import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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
import { FileAccessDto, FileAccessResponseDto, FileIdDto, FileMetadataDto } from './file.dto';
import { FileService } from './file.service';
import { StorageGateway } from './storage.gateway';

@ApiTags('files')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('files'))
export class FileController {
  constructor(private readonly files: FileService) {}

  @Get(':id')
  @ApiOperation({ summary: '查看本人未绑定上传文件元数据' })
  @ApiEnvelopeResponse(200, FileMetadataDto, '文件元数据')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '文件不存在或无权限')
  metadata(@Param() params: FileIdDto, @Req() request: RequestWithId) {
    return this.files.metadata(params.id, request.authUser!.id);
  }

  @Post(':id/access')
  @HttpCode(200)
  @ApiOperation({ summary: '申请 60 秒预览或下载 URL' })
  @ApiEnvelopeResponse(200, FileAccessResponseDto, '短期访问地址')
  @ApiErrorResponse(404, ErrorCode.RESOURCE_NOT_FOUND, '文件不存在或无权限')
  access(@Param() params: FileIdDto, @Body() body: FileAccessDto, @Req() request: RequestWithId) {
    return this.files.access(params.id, request.authUser!.id, body.mode, request.requestId);
  }

  @Post(':id/cover/access')
  @HttpCode(200)
  @ApiOperation({ summary: '申请 60 秒视频封面预览地址' })
  @ApiEnvelopeResponse(200, FileAccessResponseDto, '封面短期地址')
  cover(@Param() params: FileIdDto, @Req() request: RequestWithId) {
    return this.files.coverAccess(params.id, request.authUser!.id);
  }
}

@ApiTags('files')
@Controller(miniProgramApiPath('files/local'))
export class LocalFileController {
  constructor(private readonly storage: StorageGateway) {}

  @Get(':id')
  @ApiOperation({ summary: '仅本地替身使用的短期文件地址' })
  async local(
    @Param() params: FileIdDto,
    @Query('token') token: string | undefined,
    @Res() response: Response,
  ) {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', 404);
    const object = await this.storage.readLocal(params.id, token);
    if (!object) throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', 404);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', object.mimeType);
    response.setHeader('Content-Disposition', object.mode === 'DOWNLOAD' ? 'attachment' : 'inline');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(object.bytes);
  }
}
