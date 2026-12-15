import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../config/env.validation.js';
import { UsersModule } from '../users/users.module.js';
import { ACCESS_TOKEN_TTL_SECONDS } from './auth.constants.js';
import { AuthController } from './auth.controller.js';
import { OidcController } from './oidc.controller.js';
import { OidcService } from './oidc.service.js';
import { GoogleOidcClient } from './oidc/google-oidc.client.js';
import { OidcProviders } from './oidc/oidc-providers.js';
import { LoginCodesRepository } from './repositories/login-codes.repository.js';
import { OAuthFlowsRepository } from '../../services/oauth-flows.repository.js';
import { AuthGuard } from './guards/auth.guard.js';
import { AuthService } from './auth.service.js';
import { EmailVerificationTokensRepository } from './repositories/email-verification-tokens.repository.js';
import { PasswordHasher } from '../../common/cipher/password-hasher.js';
import { RefreshTokensRepository } from './repositories/refresh-tokens.repository.js';

@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: {
          algorithm: 'HS256',
          expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, OidcController],
  providers: [
    AuthService,
    PasswordHasher,
    EmailVerificationTokensRepository,
    RefreshTokensRepository,
    OidcService,
    OidcProviders,
    GoogleOidcClient,
    LoginCodesRepository,
    OAuthFlowsRepository,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AuthModule {}
