import { Controller, Delete, Get, HttpStatus, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { ContentSafetyDraftService } from './content-safety-draft.service';

class DraftPageDto {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
class DraftPathDto {
  @IsUUID() id!: string;
}

@ApiTags('content-safety-drafts')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('content-safety/drafts'))
export class ContentSafetyDraftController {
  constructor(private readonly drafts: ContentSafetyDraftService) {}

  @Get()
  list(@Req() req: RequestWithId, @Query() query: DraftPageDto) {
    return this.drafts.list(req.authUser!.id, query.page, query.pageSize);
  }

  @Get(':id')
  detail(@Req() req: RequestWithId, @Param() path: DraftPathDto) {
    return this.drafts.detail(req.authUser!.id, path.id);
  }

  @Delete(':id')
  async remove(@Req() req: RequestWithId, @Param() path: DraftPathDto) {
    if (!(await this.drafts.remove(req.authUser!.id, path.id)))
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    return { id: path.id, deleted: true };
  }
}
