import { Controller, Get, Query, Req } from '@nestjs/common';
import { UserService } from './user.service';

@Controller('user')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('stats')
  async getStats(@Req() req: any) {
    return this.userService.getUserStats(req.user.id);
  }

  @Get('history')
  async getHistory(
    @Req() req: any,
    @Query('start') start: string,
    @Query('end') end: string,
    @Query('type') type?: string,
  ) {
    return this.userService.getUserHistory(
      req.user.id,
      new Date(start),
      new Date(end),
      type === 'movies' ? 'movies' : 'series',
    );
  }
}