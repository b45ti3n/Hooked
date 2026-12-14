import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Redirect,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiProblem } from '../../common/decorators/api-problem.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import {
  type AuthorizeInput,
  authorizeSchema,
  type CallbackQuery,
  callbackQuerySchema,
} from '../../services/services.schemas.js';
import {
  oidcAuthorizationSchema,
  signedInSchema,
  signInProvidersSchema,
} from './dto/auth.responses.js';
import {
  type OidcExchangeInput,
  oidcExchangeSchema,
} from './dto/oidc-exchange.dto.js';
import { OidcService, type SignInProvider } from './oidc.service.js';
import { answer, type LoginResponse } from './signed-in.response.js';

/** Sign-in with an OpenID Connect provider (docs/api.md, section 4). */
@ApiTags('auth')
@Public()
@Controller('auth')
export class OidcController {
  constructor(private readonly oidc: OidcService) {}

  @Get('providers')
  @ApiOperation({ summary: 'Sign-in providers to show as buttons' })
  @ApiResponse({
    status: 200,
    description: 'The providers, in order',
    standardSchema: signInProvidersSchema,
  })
  providers(): SignInProvider[] {
    return this.oidc.listProviders();
  }

  @Post('oidc/:provider/authorize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start an OIDC sign-in, get the provider URL' })
  @ApiResponse({
    status: 200,
    description: 'URL of the sign-in page to open',
    standardSchema: oidcAuthorizationSchema,
  })
  @ApiProblem(404, '`not_found`: unknown provider')
  @ApiProblem(422, '`validation_failed`')
  async authorize(
    @Param('provider') provider: string,
    @Body({ schema: authorizeSchema }) body: AuthorizeInput,
  ): Promise<{ authorizationUrl: string }> {
    return {
      authorizationUrl: await this.oidc.authorize(provider, body.client),
    };
  }

  @Get('oidc/:provider/callback')
  @Redirect()
  @ApiOperation({
    summary:
      'Called by the provider: sign the user in, then go back to the client',
  })
  @ApiResponse({
    status: 302,
    description:
      'Always, even on error: to the callback page of the client, with `code=<one-time code>` or `error=<code>`',
    headers: {
      Location: {
        description: 'The client page to go back to',
        schema: { type: 'string' },
      },
    },
  })
  async callback(
    @Param('provider') provider: string,
    @Query({ schema: callbackQuerySchema }) query: CallbackQuery,
  ): Promise<{ url: string }> {
    return { url: await this.oidc.callback(provider, query) };
  }

  @Post('oidc/exchange')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Swap the one-time code of the callback for tokens',
    description:
      'The answer is the one of `/auth/login`, for the client that started the sign-in.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed in',
    standardSchema: signedInSchema,
  })
  @ApiProblem(400, '`invalid_code`: unknown, used or expired code')
  @ApiProblem(422, '`validation_failed`')
  async exchange(
    @Body({ schema: oidcExchangeSchema }) body: OidcExchangeInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    return answer(await this.oidc.exchange(body.code), response);
  }
}
