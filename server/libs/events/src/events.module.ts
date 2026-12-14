import { ConnectorsModule } from '@app/connectors';
import { OAuthModule } from '@app/oauth';
import { Module } from '@nestjs/common';
import { EventDispatcher } from './event-dispatcher.js';

/**
 * Turns the events services push into runs: used by the worker (the Discord Gateway) and by
 * the API (GitHub's webhooks). Needs the database module and a global `ConfigService` with
 * `OAuthEnv`.
 */
@Module({
  imports: [ConnectorsModule, OAuthModule],
  providers: [EventDispatcher],
  exports: [EventDispatcher],
})
export class EventsModule {}
