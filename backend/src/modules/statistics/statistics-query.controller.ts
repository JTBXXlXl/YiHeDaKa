import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  ActivityProgressParamsDto,
  MonthQueryDto,
  MonthResponseDto,
  ProgressPageDto,
  ProgressResponseDto,
  YearQueryDto,
  YearResponseDto,
  YearsQueryDto,
  YearsResponseDto,
} from './statistics-query.dto';
import { StatisticsQueryService } from './statistics-query.service';

@ApiTags('statistics')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('statistics'))
export class StatisticsQueryController {
  constructor(private readonly queries: StatisticsQueryService) {}
  @Get('calendar/month')
  @ApiOperation({ summary: '本人月历与月度汇总；全部活动按自然日去重' })
  @ApiEnvelopeResponse(200, MonthResponseDto, '月历')
  month(@Query() query: MonthQueryDto, @Req() req: RequestWithId) {
    return this.queries.month(req.authUser!.id, query);
  }
  @Get('years')
  @ApiOperation({ summary: '本人有活动数据的年份' })
  @ApiEnvelopeResponse(200, YearsResponseDto, '年份')
  years(@Query() query: YearsQueryDto, @Req() req: RequestWithId) {
    return this.queries.years(req.authUser!.id, query.activityId);
  }
  @Get('year')
  @ApiOperation({ summary: '本人年度 12 月概览' })
  @ApiEnvelopeResponse(200, YearResponseDto, '年度概览')
  year(@Query() query: YearQueryDto, @Req() req: RequestWithId) {
    return this.queries.year(req.authUser!.id, query);
  }
}

@ApiTags('statistics')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class ActivityProgressController {
  constructor(private readonly queries: StatisticsQueryService) {}
  @Get(':id/progress/days/:date')
  @ApiOperation({ summary: '活动发起人查看指定业务日成员进度' })
  @ApiEnvelopeResponse(200, ProgressResponseDto, '成员当日进度')
  progress(
    @Param() params: ActivityProgressParamsDto,
    @Query() query: ProgressPageDto,
    @Req() req: RequestWithId,
  ) {
    return this.queries.progress(req.authUser!.id, params.id, params.date, query);
  }
}
