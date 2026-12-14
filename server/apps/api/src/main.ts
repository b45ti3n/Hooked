import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { createOpenApiDocument } from './openapi.js';
import type { Env } from './config/env.validation.js';

async function bootstrap() {
  // Logs written before the logger is ready are kept, then go through pino.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  configureApp(app);
  app.enableShutdownHooks();

  const config = app.get(ConfigService<Env, true>);
  // One proxy hop: the client's IP is the last address the proxy added.
  if (config.get('TRUST_PROXY', { infer: true })) app.set('trust proxy', 1);

  SwaggerModule.setup('api/docs', app, () => createOpenApiDocument(app), {
    jsonDocumentUrl: 'api/docs-json',
  });

  await app.listen(config.get('API_PORT', { infer: true }));
}
await bootstrap();
