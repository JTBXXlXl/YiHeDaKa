import { Controller, Delete, Get, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { InboxService } from './inbox.service';

class InboxPageDto {
  @ApiProperty({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiProperty({ default: 20 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
class InboxItemDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

@ApiTags('inbox')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('inbox'))
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  list(@Query() query: InboxPageDto, @Req() req: RequestWithId) {
    return this.inbox.list(req.authUser!.id, query.page, query.pageSize);
  }

  @Put('read-all')
  readAll(@Req() req: RequestWithId) {
    return this.inbox.readAll(req.authUser!.id);
  }

  @Put(':id/read')
  read(@Param() path: InboxItemDto, @Req() req: RequestWithId) {
    return this.inbox.read(req.authUser!.id, path.id);
  }

  @Delete(':id')
  delete(@Param() path: InboxItemDto, @Req() req: RequestWithId) {
    return this.inbox.delete(req.authUser!.id, path.id);
  }
}
