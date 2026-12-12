import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { CheckinHistoryService } from './checkin-history.service';
import {
  HistoryDayParamsDto,
  HistoryDaysQueryDto,
  HistoryDaysResponseDto,
  HistoryDetailDto,
  HistoryIdParamsDto,
  HistoryPageQueryDto,
  HistoryRecordsResponseDto,
  HistoryVersionDto,
  HistoryVersionPageQueryDto,
  HistoryVersionParamsDto,
  HistoryVersionsResponseDto,
} from './checkin-history.dto';

@ApiTags('checkin-history')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('checkins'))
export class CheckinHistoryController {
  constructor(private readonly history: CheckinHistoryService) {}

  @Get('history/days')
  @ApiOperation({ summary: '按业务日期倒序列出有记录的日期' })
  @ApiEnvelopeResponse(200, HistoryDaysResponseDto, '历史日期')
  days(@Query() query: HistoryDaysQueryDto, @Req() request: RequestWithId) {
    return this.history.days(request.authUser!.id, query);
  }

  @Get('history/days/:date')
  @ApiOperation({ summary: '列出指定业务日的全部可见记录' })
  @ApiEnvelopeResponse(200, HistoryRecordsResponseDto, '日记录')
  day(
    @Param() params: HistoryDayParamsDto,
    @Query() query: HistoryPageQueryDto,
    @Req() request: RequestWithId,
  ) {
    return this.history.day(request.authUser!.id, params.date, query);
  }

  @Get(':id/versions/:versionNo')
  @ApiOperation({ summary: '读取指定版本的完整快照' })
  @ApiEnvelopeResponse(200, HistoryVersionDto, '版本详情')
  version(@Param() params: HistoryVersionParamsDto, @Req() request: RequestWithId) {
    return this.history.version(request.authUser!.id, params.id, params.versionNo);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: '按版本号倒序列出历史快照' })
  @ApiEnvelopeResponse(200, HistoryVersionsResponseDto, '版本历史')
  versions(
    @Param() params: HistoryIdParamsDto,
    @Query() query: HistoryVersionPageQueryDto,
    @Req() request: RequestWithId,
  ) {
    return this.history.versions(request.authUser!.id, params.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: '读取可见记录的当前版本详情' })
  @ApiEnvelopeResponse(200, HistoryDetailDto, '记录详情')
  detail(@Param() params: HistoryIdParamsDto, @Req() request: RequestWithId) {
    return this.history.detail(request.authUser!.id, params.id);
  }
}
