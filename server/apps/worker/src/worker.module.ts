import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ConnectorsModule } from '@app/connectors';
import { DatabaseModule } from '@app/database';
import { EventsModule } from '@app/events';
import { OAuthModule } from '@app/oauth';
import { loggerParams, ROOT_ENV_FILE } from '@app/shared';
import { LoggerModule } from 'nestjs-pino';
import { ExpiredRows } from './cleanup/expired-rows.js';
import { validateEnv, type WorkerEnv } from './config/env.js';
import { DiscordCommandSync } from './discord/discord-commands.sync.js';
import { DiscordGateway } from './discord/discord-gateway.service.js';
import { OutlookNotifications } from './outlook/outlook-notifications.js';
import { OutlookSubscriptions } from './outlook/outlook-subscriptions.js';
import { PushNotificationQueue } from './push/push-notification-queue.js';
import { RUN_EXECUTOR_OPTIONS, RunExecutor } from './runs/run-executor.js';
import { RunQueue } from './runs/run-queue.js';
import { TriggerPoller } from './triggers/trigger-poller.js';
import { WorkerController } from './worker.controller.js';
import { WorkerScheduler } from './worker.scheduler.js';
import { WorkerService } from './worker.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ROOT_ENV_FILE,
      expandVariables: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>) =>
        loggerParams(config.get('NODE_ENV', { infer: true })),
    }),
    DatabaseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>) => ({
        url: config.get('DATABASE_URL', { infer: true }),
      }),
    }),
    ScheduleModule.forRoot(),
    ConnectorsModule,
    OAuthModule,
    EventsModule,
  ],
  controllers: [WorkerController],
  providers: [
    WorkerService,
    RunQueue,
    RunExecutor,
    TriggerPoller,
    DiscordCommandSync,
    DiscordGateway,
    WorkerScheduler,
    ExpiredRows,
    OutlookNotifications,
    OutlookSubscriptions,
    PushNotificationQueue,
    {
      provide: RUN_EXECUTOR_OPTIONS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>) => ({
        concurrency: config.get('WORKER_CONCURRENCY', { infer: true }),
      }),
    },
  ],
})
export class WorkerModule {}
