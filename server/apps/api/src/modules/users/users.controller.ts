import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../common/errors/api-error.js';
import { ApiProblem } from '../../common/decorators/api-problem.decorator.js';
import { userProfileSchema } from './dto/users.responses.js';
import { type UserProfile, UsersRepository } from './users.repository.js';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersRepository) {}

  @Get('me')
  @ApiOperation({ summary: 'Profile of the signed-in user' })
  @ApiResponse({
    status: 200,
    description: 'Profile',
    standardSchema: userProfileSchema,
  })
  @ApiProblem(401, '`unauthenticated`')
  async profile(@CurrentUser() user: AuthenticatedUser): Promise<UserProfile> {
    const profile = await this.users.findProfile(user.id);
    if (!profile) throw ApiError.unauthenticated();
    return profile;
  }
}
