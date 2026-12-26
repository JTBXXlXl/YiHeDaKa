import { Body, Controller, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { staffApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { HELP_WRITE_ROLES, MODERATION_ROLES } from '../platform/platform-role.constants';
import { PlatformRoleService } from '../platform/platform-role.service';
import { BookDto, BookIdDto, CatalogBookDto, ReviewBookDto } from './book.dto';
import { BookFeatureDisabledGuard } from './book-feature-disabled.guard';
import { BookService } from './book.service';

@ApiTags('staff-books')
@ApiBearerAuth()
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@UseGuards(AccessGuard, BookFeatureDisabledGuard)
@Controller(staffApiPath('books'))
export class StaffBooksController {
  constructor(
    private readonly books: BookService,
    private readonly roles: PlatformRoleService,
  ) {}

  @Post('catalog')
  @ApiOperation({ summary: '平台创建系统目录书（微信会话 SUPER）' })
  @ApiEnvelopeResponse(201, BookDto, '系统书')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async createCatalog(
    @Body() body: CatalogBookDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    await this.roles.requireAny(req.authUser!.id, HELP_WRITE_ROLES, '无系统书创建权限');
    return this.books.createCatalog(req.authUser!.id, body, key, req.requestId);
  }

  @Post(':id/review')
  @HttpCode(200)
  @ApiOperation({ summary: '平台审核公开书申请（微信会话）' })
  @ApiEnvelopeResponse(200, BookDto, '审核结果')
  async review(
    @Param() path: BookIdDto,
    @Body() body: ReviewBookDto,
    @Req() req: RequestWithId,
  ) {
    await this.roles.requireAny(req.authUser!.id, MODERATION_ROLES, '无公开书审核权限');
    return this.books.reviewByUser(req.authUser!.id, path.id, body, req.requestId);
  }
}
