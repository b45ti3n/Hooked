import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiProblem } from '../../common/decorators/api-problem.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { webhookReceiptSchema } from './dto/webhooks.responses.js';
import type { RawBodyRequest } from './raw-body.middleware.js';
import { WebhooksService } from './webhooks.service.js';

/** Where `configureApp` mounts the raw body reader, under the global prefix. */
export const WEBHOOKS_PATH = 'webhooks';

@ApiTags('webhooks')
@Controller(WEBHOOKS_PATH)
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Public()
  @Post(':serviceId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Called by a service that pushes its events (GitHub)',
    description:
      'Signed by the service, not authenticated by a token. The events become runs, which the worker executes. A delivery received again starts nothing.',
  })
  // Decorators apply bottom-up: the document lists Event, Delivery, then Signature.
  @ApiHeader({
    name: 'X-Hub-Signature-256',
    required: true,
    description: 'HMAC-SHA256 of the body with the webhook secret',
  })
  @ApiHeader({ name: 'X-GitHub-Delivery', required: true })
  @ApiHeader({ name: 'X-GitHub-Event', required: true })
  @ApiResponse({
    status: 202,
    description: 'Received',
    standardSchema: webhookReceiptSchema,
  })
  @ApiProblem(
    400,
    '`bad_request`: a header is missing, or the body is not JSON',
  )
  @ApiProblem(401, '`invalid_signature`')
  @ApiProblem(404, '`not_found`: the service sends no webhooks')
  @ApiProblem(413, '`payload_too_large`: more than 25 MB')
  async receive(
    @Param('serviceId') serviceId: string,
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') deliveryId: string | undefined,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Req() request: RawBodyRequest,
  ): Promise<{ queued: number }> {
    const queued = await this.webhooks.receive(
      serviceId,
      { event, deliveryId, signature },
      request.rawBody,
    );
    return { queued };
  }
}
