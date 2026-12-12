import { Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { CreateNudgeDto, NudgeActivityPathDto } from './nudge.dto';
import { NudgeService } from './nudge.service';

@ApiTags('nudges')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class NudgeController {
  constructor(private readonly nudges: NudgeService) {}
  @Get(':id/nudge-candidates')
  candidates(
    @Param() path: NudgeActivityPathDto,
    @Req() req: RequestWithId,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.nudges.candidates(
      req.authUser!.id,
      path.id,
      Number(page ?? 1),
      Number(pageSize ?? 20),
    );
  }
  @Post(':id/nudges')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  create(
    @Param() path: NudgeActivityPathDto,
    @Body() body: CreateNudgeDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.nudges.create(req.authUser!.id, path.id, body, key, req.requestId);
  }
  @Get(':id/nudges')
  list(
    @Param() path: NudgeActivityPathDto,
    @Req() req: RequestWithId,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.nudges.list(req.authUser!.id, path.id, Number(page ?? 1), Number(pageSize ?? 20));
  }
}
