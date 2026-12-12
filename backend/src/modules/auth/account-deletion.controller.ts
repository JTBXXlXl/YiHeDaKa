import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { AccessGuard } from './access.guard';
import {
  AccountDeletionPreflightDto,
  AccountDeletionResultDto,
  ConfirmAccountDeletionDto,
} from './account-deletion.dto';
import { AccountDeletionService } from './account-deletion.service';

@ApiTags('account-deletion')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me'))
export class AccountDeletionController {
  constructor(private readonly accountDeletion: AccountDeletionService) {}

  @Get('account-deletion/preflight')
  @ApiOperation({ summary: '账号注销预检：返回 canDelete 与 blockers' })
  @ApiEnvelopeResponse(200, AccountDeletionPreflightDto, '预检结果')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话失效')
  @ApiErrorResponse(409, ErrorCode.ACCOUNT_ALREADY_DELETED, '账号已注销')
  preflight(@Req() request: RequestWithId): Promise<AccountDeletionPreflightDto> {
    return this.accountDeletion.preflight(request.authUser!.id);
  }

  @Post('account-deletion')
  @HttpCode(200)
  @ApiOperation({ summary: '确认账号注销；立即不可逆' })
  @ApiEnvelopeResponse(200, AccountDeletionResultDto, '已注销')
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '须 confirm=true')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话失效')
  @ApiErrorResponse(409, ErrorCode.ACCOUNT_DELETION_BLOCKED, '存在阻断条件')
  confirm(
    @Body() body: ConfirmAccountDeletionDto,
    @Req() request: RequestWithId,
  ): Promise<AccountDeletionResultDto> {
    return this.accountDeletion.confirm(request.authUser!.id, body.confirm, request.requestId);
  }
}
