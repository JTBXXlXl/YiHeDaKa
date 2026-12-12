import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  BookBindingPathDto,
  BookContentAccessDto,
  BookContentPreviewDto,
  BookDto,
  BookIdDto,
  BookPageDto,
  BookPageResponseDto,
  BookReadDto,
  BookRefDto,
  CreateBookDto,
  MyBooksQueryDto,
  PublicBookPageDto,
} from './book.dto';
import { BookService } from './book.service';
import { BookFeatureDisabledGuard } from './book-feature-disabled.guard';

@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto, description: 'SESSION_INVALID' })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto, description: 'CONFLICT' })
@UseGuards(AccessGuard, BookFeatureDisabledGuard)
@ApiTags('books')
@Controller(miniProgramApiPath('books'))
export class BookController {
  constructor(private readonly books: BookService) {}

  @Post()
  @UseInterceptors(FileInterceptor('cover', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8–80 位，重试复用同一键' })
  @ApiOperation({ summary: '创建本人书本' })
  @ApiEnvelopeResponse(201, BookDto, '创建结果')
  create(
    @Body() body: CreateBookDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
    @UploadedFile() cover?: { buffer: Buffer; mimetype: string },
  ) {
    return this.books.create(req.authUser!.id, body, key, req.requestId, cover);
  }

  @Get(':id/cover')
  @ApiOperation({ summary: '读取本人上传的书本封面' })
  async cover(@Param() path: BookIdDto, @Req() req: RequestWithId, @Res() response: Response) {
    const cover = await this.books.cover(req.authUser!.id, path.id);
    response.setHeader('Content-Type', cover.mimeType);
    response.setHeader('Cache-Control', 'private, max-age=60');
    response.send(cover.bytes);
  }

  @Get(':id/read')
  @ApiOperation({ summary: '按当前书架、活动或公开权限读取书本正文' })
  @ApiEnvelopeResponse(200, BookReadDto, '正文与文件元数据')
  read(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.read(req.authUser!.id, path.id);
  }

  @Post(':id/personal-reading/context')
  @HttpCode(200)
  @ApiOperation({ summary: '取得本人书籍的个人阅读打卡上下文' })
  personalReadingContext(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.personalReadingContext(req.authUser!.id, path.id);
  }

  @Post(':id/content/access')
  @HttpCode(200)
  @ApiOperation({ summary: '获取书本内容文件的短期下载地址' })
  @ApiEnvelopeResponse(200, BookContentAccessDto, '60 秒文件地址')
  contentAccess(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.contentAccess(req.authUser!.id, path.id);
  }

  @Post(':id/content/preview')
  @HttpCode(200)
  @ApiOperation({ summary: '将 PDF/DOC/DOCX 转为页内预览图流（短期 URL）' })
  @ApiEnvelopeResponse(200, BookContentPreviewDto, '预览页图')
  contentPreview(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.contentPreview(req.authUser!.id, path.id);
  }

  @Get()
  @ApiOperation({ summary: '查询本人书本' })
  @ApiEnvelopeResponse(200, BookPageResponseDto, '书本列表')
  mine(@Query() query: MyBooksQueryDto, @Req() req: RequestWithId) {
    return this.books.mine(req.authUser!.id, query);
  }

  @Get('discover/public')
  @ApiOperation({ summary: '搜索已审核通过的公开书和系统目录；不返回正文与文件 ID' })
  @ApiEnvelopeResponse(200, PublicBookPageDto, '公开书目录')
  discover(@Query() query: MyBooksQueryDto) {
    return this.books.discover(query);
  }

  @Post(':id/publication-request')
  @HttpCode(200)
  @ApiOperation({ summary: '作者申请公开，需后台审核' })
  @ApiEnvelopeResponse(200, BookDto, '申请结果')
  requestPublication(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.requestPublication(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/withdraw-publication')
  @HttpCode(200)
  @ApiOperation({ summary: '作者撤回公开；立即停止他人新引用' })
  @ApiEnvelopeResponse(200, BookDto, '撤回结果')
  withdrawPublication(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.withdrawPublication(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOperation({ summary: '创建者归档书本' })
  @ApiEnvelopeResponse(200, BookDto, '归档结果')
  archive(@Param() path: BookIdDto, @Req() req: RequestWithId) {
    return this.books.archive(req.authUser!.id, path.id, req.requestId);
  }
}

@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto, description: 'SESSION_INVALID' })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto, description: 'CONFLICT' })
@UseGuards(AccessGuard, BookFeatureDisabledGuard)
@ApiTags('group books')
@Controller(miniProgramApiPath('groups'))
export class BookShelfController {
  constructor(private readonly books: BookService) {}

  @Post(':id/books/create')
  @UseInterceptors(FileInterceptor('cover', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '在圈子中创建书本；有效圈成员可用' })
  @ApiEnvelopeResponse(201, BookDto, '圈子书本')
  create(
    @Param() path: BookIdDto,
    @Body() body: CreateBookDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
    @UploadedFile() cover?: { buffer: Buffer; mimetype: string },
  ) {
    return this.books.createInGroup(req.authUser!.id, path.id, body, key, req.requestId, cover);
  }

  @Get(':id/books')
  @ApiOperation({ summary: '有效群成员查看圈子书架' })
  @ApiEnvelopeResponse(200, BookPageResponseDto, '书架列表')
  list(@Param() path: BookIdDto, @Query() page: BookPageDto, @Req() req: RequestWithId) {
    return this.books.groupBooks(req.authUser!.id, path.id, page);
  }

  @Post(':id/books')
  @HttpCode(200)
  @ApiOperation({ summary: '有效群成员添加本人书本到书架；重复添加幂等' })
  @ApiEnvelopeResponse(200, BookDto, '书架书本')
  add(@Param() path: BookIdDto, @Body() body: BookRefDto, @Req() req: RequestWithId) {
    return this.books.addToGroup(req.authUser!.id, path.id, body.bookId, req.requestId);
  }

  @Delete(':id/books/:bookId')
  @ApiOperation({ summary: '添加者或群管理员移除书架关联' })
  remove(@Param() path: BookBindingPathDto, @Req() req: RequestWithId) {
    return this.books.removeFromGroup(req.authUser!.id, path.id, path.bookId, req.requestId);
  }
}

@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto, description: 'SESSION_INVALID' })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto, description: 'CONFLICT' })
@UseGuards(AccessGuard, BookFeatureDisabledGuard)
@ApiTags('activity books')
@Controller(miniProgramApiPath('activities'))
export class ActivityBooksController {
  constructor(private readonly books: BookService) {}

  @Get(':id/books')
  @ApiOperation({ summary: '有权访问活动的用户查询当前绑定书本' })
  @ApiEnvelopeResponse(200, BookPageResponseDto, '绑定书本列表')
  list(@Param() path: BookIdDto, @Query() page: BookPageDto, @Req() req: RequestWithId) {
    return this.books.activityBooks(req.authUser!.id, path.id, page);
  }

  @Post(':id/books')
  @HttpCode(200)
  @ApiOperation({ summary: '活动创建者绑定书本，最多 50 本；重复绑定幂等' })
  @ApiEnvelopeResponse(200, BookDto, '绑定书本')
  bind(@Param() path: BookIdDto, @Body() body: BookRefDto, @Req() req: RequestWithId) {
    return this.books.bind(req.authUser!.id, path.id, body.bookId, req.requestId);
  }

  @Delete(':id/books/:bookId')
  @ApiOperation({ summary: '活动创建者解除绑定；不改变历史提交' })
  unbind(@Param() path: BookBindingPathDto, @Req() req: RequestWithId) {
    return this.books.unbind(req.authUser!.id, path.id, path.bookId, req.requestId);
  }
}
