import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiNoContentResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { hours } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS } from './auth.constants.js';
import { type LoginInput, loginSchema } from './dto/login.dto.js';
import {
  type RefreshTokenInput,
  refreshTokenSchema,
} from './dto/refresh-token.dto.js';
import { type RegisterInput, registerSchema } from './dto/register.dto.js';
import {
  type VerifyEmailInput,
  verifyEmailSchema,
} from './dto/verify-email.dto.js';
import { AuthService } from './auth.service.js';
import { answer, type LoginResponse } from './signed-in.response.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimited } from '../../common/decorators/rate-limited.decorator.js';
import { ApiProblem } from '../../common/decorators/api-problem.decorator.js';
import { registeredSchema, signedInSchema } from './dto/auth.responses.js';

@ApiTags('auth')
@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  // Each request sends an email: few per address, so nobody's inbox gets flooded.
  @RateLimited({ email: { limit: 3, ttl: hours(1) } })
  @ApiOperation({
    summary: 'Create an account and send the confirmation email',
    description:
      'Always 202, even when the email is taken (that address gets a different email instead).',
  })
  @ApiResponse({
    status: 202,
    description: 'Done',
    standardSchema: registeredSchema,
  })
  @ApiProblem(422, '`validation_failed`')
  async register(
    @Body({ schema: registerSchema }) body: RegisterInput,
  ): Promise<object> {
    await this.auth.register(body);
    return {};
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Confirm the email with the emailed token' })
  @ApiNoContentResponse({ description: 'Email confirmed' })
  @ApiProblem(400, '`invalid_token`: unknown, used or expired token')
  @ApiProblem(422, '`validation_failed`')
  async verifyEmail(
    @Body({ schema: verifyEmailSchema }) body: VerifyEmailInput,
  ): Promise<void> {
    await this.auth.verifyEmail(body.token);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @RateLimited()
  @ApiOperation({
    summary: 'Sign in with email and password',
    description:
      'The refresh token is in the body for `mobile`, in the `area_refresh` cookie for `web`.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed in',
    standardSchema: signedInSchema,
  })
  @ApiProblem(401, '`invalid_credentials`')
  @ApiProblem(403, '`email_not_verified`')
  @ApiProblem(422, '`validation_failed`')
  async login(
    @Body({ schema: loginSchema }) body: LoginInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    return answer(await this.auth.login(body), response);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'New access token, rotated refresh token',
    description:
      'Web: no body, the `area_refresh` cookie. Mobile: `{ "refreshToken": "…" }`. The answer is the one of `/auth/login`.',
  })
  // Web clients send no body: the token is in the cookie.
  @ApiBody({ required: false })
  @ApiResponse({
    status: 200,
    description: 'New tokens',
    standardSchema: signedInSchema,
  })
  @ApiProblem(
    401,
    '`invalid_refresh_token`: unknown, expired, revoked or reused',
  )
  @ApiProblem(422, '`validation_failed`')
  async refresh(
    @Body({ schema: refreshTokenSchema }) body: RefreshTokenInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const signedIn = await this.auth.refresh(
      body?.refreshToken ?? refreshCookie(request),
    );
    return answer(signedIn, response);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Revoke the refresh token',
    description:
      'Same input as `/auth/refresh`. Always 204, even if the token was already invalid.',
  })
  @ApiBody({ required: false })
  @ApiNoContentResponse({ description: 'Signed out' })
  @ApiProblem(422, '`validation_failed`')
  async logout(
    @Body({ schema: refreshTokenSchema }) body: RefreshTokenInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const cookie = refreshCookie(request);
    await this.auth.logout(body?.refreshToken ?? cookie);
    if (cookie !== undefined) {
      response.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS);
    }
  }
}

/** The web client's refresh token, from the `Cookie` header. No cookie parser needed. */
function refreshCookie(request: Request): string | undefined {
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const [name, ...value] = pair.trim().split('=');
    if (name === REFRESH_COOKIE) {
      try {
        return decodeURIComponent(value.join('='));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
