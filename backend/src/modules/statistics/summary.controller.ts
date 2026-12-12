import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  SaveSummaryPresetDto,
  SummaryIdDto,
  SummaryOverviewDto,
  SummaryPageDto,
  SummaryPresetListDto,
  SummaryPresetQueryDto,
  SummaryPresetResponseDto,
  SummaryRangeDto,
  SummaryTextDto,
  SummaryTextResponseDto,
} from './summary.dto';
import { SummaryService } from './summary.service';

@ApiTags('summaries')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class ActivitySummaryController {
  constructor(private readonly service: SummaryService) {}
  @Get(':id/summaries/overview')
  @ApiOperation({ summary: '发起人查看活动汇总概览' })
  @ApiEnvelopeResponse(200, SummaryOverviewDto, '汇总概览')
  overview(
    @Param() path: SummaryIdDto,
    @Query() query: SummaryRangeDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.overview(req.authUser!.id, path.id, query);
  }
  @Get(':id/summaries/by-member')
  @ApiOperation({ summary: '发起人分页查看成员汇总；脱敏手机号需额外授权' })
  @ApiEnvelopeResponse(200, SummaryPageDto, '成员汇总')
  byMember(
    @Param() path: SummaryIdDto,
    @Query() query: SummaryRangeDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.byMember(req.authUser!.id, path.id, query, req.requestId);
  }
  @Get(':id/summaries/by-date')
  @ApiOperation({ summary: '发起人分页查看日期汇总' })
  @ApiEnvelopeResponse(200, SummaryPageDto, '日期汇总')
  byDate(@Param() path: SummaryIdDto, @Query() query: SummaryRangeDto, @Req() req: RequestWithId) {
    return this.service.byDate(req.authUser!.id, path.id, query);
  }
  @Post(':id/summaries/text')
  @ApiOperation({ summary: '发起人生成可复制纯文本汇总；未完成名单有长度上限' })
  @ApiEnvelopeResponse(201, SummaryTextResponseDto, '纯文本汇总')
  text(@Param() path: SummaryIdDto, @Body() body: SummaryTextDto, @Req() req: RequestWithId) {
    return this.service.text(req.authUser!.id, path.id, body);
  }
}

@ApiTags('summaries')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupSummaryController {
  constructor(private readonly service: SummaryService) {}
  @Get(':id/summaries/by-activity')
  @ApiOperation({ summary: '群主或管理员分页查看群内活动横向汇总' })
  @ApiEnvelopeResponse(200, SummaryPageDto, '活动汇总')
  byActivity(
    @Param() path: SummaryIdDto,
    @Query() query: SummaryRangeDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.byActivity(req.authUser!.id, path.id, query);
  }
}

@ApiTags('summary-presets')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('summary-presets'))
export class SummaryPresetController {
  constructor(private readonly service: SummaryService) {}
  @Post()
  @ApiOperation({ summary: '保存本人汇总预设；同名同内容幂等' })
  @ApiEnvelopeResponse(201, SummaryPresetResponseDto, '汇总预设')
  save(@Body() body: SaveSummaryPresetDto, @Req() req: RequestWithId) {
    return this.service.savePreset(req.authUser!.id, body);
  }
  @Get()
  @ApiOperation({ summary: '列出本人仍有权限使用的汇总预设' })
  @ApiEnvelopeResponse(200, SummaryPresetListDto, '汇总预设列表')
  list(@Query() query: SummaryPresetQueryDto, @Req() req: RequestWithId) {
    return this.service.presets(
      req.authUser!.id,
      query.scopeType,
      query.scopeId,
      query.page,
      query.pageSize,
    );
  }
}
