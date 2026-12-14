import { Writable } from 'node:stream';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { loggerParams } from '@app/shared';
import { Logger, LoggerModule } from 'nestjs-pino';
import request from 'supertest';
import { ProblemDetailsFilter } from './filters/problem-details.filter.js';

@Controller()
class TestController {
  @Get('ok')
  ok(): { ok: true } {
    return { ok: true };
  }

  @Get('boom')
  boom(): never {
    throw new Error('connect to postgres://area:hunter2@db failed');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('Logging', () => {
  let app: INestApplication;
  let lines: Record<string, unknown>[];

  beforeEach(async () => {
    lines = [];
    const destination = new Writable({
      write(chunk: Buffer, _encoding, done) {
        for (const line of chunk.toString().split('\n').filter(Boolean)) {
          lines.push(JSON.parse(line) as Record<string, unknown>);
        }
        done();
      },
    });

    const module = await Test.createTestingModule({
      imports: [LoggerModule.forRoot(loggerParams('test', destination))],
      controllers: [TestController],
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    }).compile();
    app = module.createNestApplication({ bufferLogs: true });
    app.useLogger(app.get(Logger));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  /** The log lines written for the request with this id. */
  const linesOf = (id: string) =>
    lines.filter(
      (line) => (line.req as { id?: string } | undefined)?.id === id,
    );

  it('gives a 500 a traceId that matches the request id, and logs the error under it', async () => {
    const response = await request(app.getHttpServer())
      .get('/boom')
      .expect(500);

    const id = response.headers['x-request-id'] as string;
    expect(id).toMatch(UUID);
    expect(response.body).toEqual({
      status: 500,
      code: 'internal_error',
      title: 'Internal server error',
      traceId: id,
    });

    const logged = lines.find((line) => line.traceId === id);
    expect(logged?.msg).toBe('Unhandled error');
    expect((logged?.err as { stack?: string } | undefined)?.stack).toContain('hunter2');
  });

  it('never returns internal details to the client', async () => {
    const response = await request(app.getHttpServer()).get('/boom');
    expect(response.text).not.toContain('hunter2');
    expect(response.text).not.toContain('postgres');
    expect(response.text).not.toContain('logging.spec');
  });

  it('logs [Redacted] for the Authorization and Cookie headers', async () => {
    const response = await request(app.getHttpServer())
      .get('/ok')
      .set('Authorization', 'Bearer my-secret-token')
      .set('Cookie', 'refresh=my-secret-cookie')
      .expect(200);

    const [line] = linesOf(response.headers['x-request-id'] as string);
    const headers = (line?.req as { headers: Record<string, string> } | undefined)?.headers;
    expect(headers?.authorization).toBe('[Redacted]');
    expect(headers?.cookie).toBe('[Redacted]');
    expect(JSON.stringify(lines)).not.toContain('my-secret');
  });

  it('reuses a valid X-Request-Id sent by the client', async () => {
    const id = '3f2c8a10-1234-4abc-8def-0123456789ab';
    await request(app.getHttpServer())
      .get('/ok')
      .set('X-Request-Id', id)
      .expect('X-Request-Id', id);
    expect(linesOf(id)).toHaveLength(1);
  });

  it('replaces an X-Request-Id that is not a UUID', async () => {
    const response = await request(app.getHttpServer())
      .get('/ok')
      .set('X-Request-Id', 'not-a-uuid');

    const id = response.headers['x-request-id'] as string;
    expect(id).toMatch(UUID);
    expect(linesOf(id)).toHaveLength(1);
  });

  it('redacts secret fields in logged objects', () => {
    app
      .get(Logger)
      .log({ user: { password: 'p', refreshToken: 'r' } }, 'Users');
    const line = lines.find((l) => l.context === 'Users');
    expect(line?.user).toEqual({
      password: '[Redacted]',
      refreshToken: '[Redacted]',
    });
  });
});
