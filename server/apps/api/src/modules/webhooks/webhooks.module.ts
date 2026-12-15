import { EventsModule } from '@app/events';
import { Module } from '@nestjs/common';
import { GitHubWebhooksService } from './github-webhooks.service.js';
import { OutlookWebhooksService } from './outlook-webhooks.service.js';
import { PushRepository } from './push.repository.js';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [EventsModule],
  controllers: [WebhooksController],
  providers: [GitHubWebhooksService, OutlookWebhooksService, PushRepository],
})
export class WebhooksModule {}
