import { Module } from '@nestjs/common';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { DatabaseModule } from '@app/database';
import { loggerParams, ROOT_ENV_FILE } from '@app/shared';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './modules/auth/auth.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter.js';
import { RATE_LIMITS } from './common/guards/rate-limit.guard.js';
import { SchemaValidationPipe } from './common/pipes/schema-validation.pipe.js';
import { type Env, validateEnv } from './config/env.validation.js';
import { AppMailModule } from './modules/mail/mail.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { RunsModule } from './modules/runs/runs.module.js';
import { WorkflowsModule } from './modules/workflows/workflows.module.js';
import { ServicesModule } from './services/services.module.js';
import { WebhooksModule } from './modules/webhooks/webhooks.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ROOT_ENV_FILE,
      // ${VAR} in a value is replaced by VAR: DATABASE_URL is built from POSTGRES_*.
      expandVariables: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        loggerParams(config.get('NODE_ENV', { infer: true })),
    }),
    DatabaseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        url: config.get('DATABASE_URL', { infer: true }),
      }),
    }),
    // Only on the routes marked @RateLimited(): RateLimitGuard isn't global.
    ThrottlerModule.forRoot({ throttlers: RATE_LIMITS, setHeaders: false }),
    AppMailModule,
    AuthModule,
    UsersModule,
    CatalogModule,
    HealthModule,
    WorkflowsModule,
    RunsModule,
    ServicesModule,
    WebhooksModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: SchemaValidationPipe },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
