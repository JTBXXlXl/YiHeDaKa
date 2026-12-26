import { RetiredFeatureGuard } from '../../common/http/retired-feature.guard';
import { Body, Controller, Get, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  CompletionDateQueryDto,
  CompletionIdDto,
  CompletionResponseDto,
  GroupCompletionRuleDto,
} from './completion.dto';
import { CompletionService } from './completion.service';

@ApiTags('completion')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class TaskCompletionController {
  constructor(private readonly completion: CompletionService) {}
  @Get(':id/completion')
  @ApiOperation({ summary: '读取任务每日完成状态' })
  @ApiEnvelopeResponse(200, CompletionResponseDto, '任务完成状态')
  get(
    @Param() path: CompletionIdDto,
    @Query() query: CompletionDateQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.completion.get('TASK', path.id, req.authUser!.id, query.date);
  }
}

@ApiTags('completion')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('plans'))
export class PlanCompletionController {
  constructor(private readonly completion: CompletionService) {}
  @Get(':id/completion')
  @ApiOperation({ summary: '读取计划每日完成状态' })
  @ApiEnvelopeResponse(200, CompletionResponseDto, '计划完成状态')
  get(
    @Param() path: CompletionIdDto,
    @Query() query: CompletionDateQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.completion.get('PLAN', path.id, req.authUser!.id, query.date);
  }
}

@ApiTags('completion')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupCompletionController {
  constructor(private readonly completion: CompletionService) {}
  @Get(':id/completion')
  @ApiOperation({ summary: '读取可选圈子每日完成状态' })
  @ApiEnvelopeResponse(200, CompletionResponseDto, '圈完成状态')
  get(
    @Param() path: CompletionIdDto,
    @Query() query: CompletionDateQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.completion.get('GROUP', path.id, req.authUser!.id, query.date);
  }
  @Put(':id/completion-rule')
  @UseGuards(RetiredFeatureGuard)
  @ApiOperation({ summary: '圈子完成规则已关闭，返回 404', deprecated: true })
  configure(
    @Param() path: CompletionIdDto,
    @Body() body: GroupCompletionRuleDto,
    @Req() req: RequestWithId,
  ) {
    return this.completion.configureGroup(path.id, req.authUser!.id, body, req.requestId);
  }
}
