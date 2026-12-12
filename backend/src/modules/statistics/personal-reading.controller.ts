import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { PersonalReadingQueryDto, PersonalReadingStatDto } from './personal-reading.dto';
import { PersonalReadingService } from './personal-reading.service';

@ApiTags('statistics')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('statistics'))
export class PersonalReadingController {
  constructor(private readonly reading: PersonalReadingService) {}
  @Get('reading')
  @ApiOperation({ summary: '本人周／月阅读打卡统计，涵盖个人与圈子 CHECKIN 活动' })
  @ApiEnvelopeResponse(200, PersonalReadingStatDto, '本人阅读统计')
  own(@Query() query: PersonalReadingQueryDto, @Req() req: RequestWithId) {
    return this.reading.own(req.authUser!.id, query.period);
  }
}
