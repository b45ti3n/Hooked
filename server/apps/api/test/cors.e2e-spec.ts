import request from 'supertest';
import { createTestApp, type TestApp } from './test-app.js';

describe('CORS (e2e)', () => {
  let t: TestApp;
  const webUrl = () => process.env.WEB_URL!.replace(/\/+$/, '');
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('lets the web client send credentialed requests', async () => {
    const response = await http()
      .options('/api/v1/auth/login')
      .set('Origin', webUrl())
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(webUrl());
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('allows no other origin', async () => {
    const response = await http()
      .options('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
