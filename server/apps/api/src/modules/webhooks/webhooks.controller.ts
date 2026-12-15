import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiProblem } from '../../common/decorators/api-problem.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import {
  githubReceiptSchema,
  outlookReceiptSchema,
} from './dto/webhooks.responses.js';
import { GitHubWebhooksService } from './github-webhooks.service.js';
import { OutlookWebhooksService } from './outlook-webhooks.service.js';
import type { RawBodyRequest } from './raw-body.middleware.js';

/** Where `configureApp` mounts the raw body reader, under the global prefix. */
export const WEBHOOKS_PATH = 'webhooks';

@ApiTags('webhooks')
@Controller(WEBHOOKS_PATH)
export class WebhooksController {
  constructor(
    private readonly github: GitHubWebhooksService,
    private readonly outlook: OutlookWebhooksService,
  ) {}

  @Public()
  @Post('outlook_mail')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Called by Microsoft Graph for Outlook Mail',
    description:
      "Graph checks the URL with `?validationToken=`, answered with the token as plain text. Then it sends change and lifecycle notifications of the users' Inbox subscriptions, authenticated by each subscription's `clientState`. They are queued for the worker, which reads the emails and starts the runs.",
  })
  @ApiQuery({
    name: 'validationToken',
    required: false,
    description:
      'Sent by Graph to check the URL when a subscription is created',
  })
  @ApiResponse({
    status: 200,
    description: 'The validation token, as plain text',
    content: { 'text/plain': { schema: { type: 'string' } } },
  })
  @ApiResponse({
    status: 202,
    description: 'Notifications received',
    standardSchema: outlookReceiptSchema,
  })
  @ApiProblem(
    400,
    '`bad_request`: the body is not a Graph notification, or the validation token is too long',
  )
  @ApiProblem(
    401,
    '`invalid_signature`: a clientState does not match its subscription',
  )
  @ApiProblem(413, '`payload_too_large`: more than 25 MB')
  async receiveOutlook(
    @Query('validationToken') validationToken: string | undefined,
    @Req() request: RawBodyRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ accepted: number } | string> {
    if (typeof validationToken === 'string') {
      const token = this.outlook.validate(validationToken);
      response
        .status(HttpStatus.OK)
        .type('text/plain')
        .setHeader('X-Content-Type-Options', 'nosniff');
      return token;
    }
    return { accepted: await this.outlook.receive(request.rawBody) };
  }

  @Public()
  @Post('github')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Called by GitHub',
    description:
      'The webhooks of every repository the Hooked GitHub App is installed on. Signed with the webhook secret, not authenticated by a token. The events become runs, which the worker executes. A delivery received again starts nothing.',
  })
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
    standardSchema: githubReceiptSchema,
  })
  @ApiProblem(
    400,
    '`bad_request`: a header is missing, or the body is not JSON',
  )
  @ApiProblem(401, '`invalid_signature`')
  @ApiProblem(413, '`payload_too_large`: more than 25 MB')
  async receiveGitHub(
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') deliveryId: string | undefined,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Req() request: RawBodyRequest,
  ): Promise<{ queued: number }> {
    const queued = await this.github.receive(
      { event, deliveryId, signature },
      request.rawBody,
    );
    return { queued };
  }
}
