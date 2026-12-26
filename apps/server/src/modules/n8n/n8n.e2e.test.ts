import { n8nConnectionListSchema, n8nConnectionSchema } from '@aiteam/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startTestApplication, type TestApplication } from '../../test-support/test-application';

const API_KEY = 'n8n-secret-key-1234';
const CONNECTIONS_URL = '/api/n8n/connections';

describe('n8n connections', () => {
  let app: TestApplication;

  beforeEach(async () => {
    app = await startTestApplication();
  });

  afterEach(async () => {
    await app.closeApplication();
  });

  const saveNew = (change: Record<string, unknown> = {}) =>
    app.callApi('POST', CONNECTIONS_URL, {
      name: 'n8n trên máy',
      baseUrl: 'http://localhost:5678/',
      apiKey: API_KEY,
      ...change,
    });
  const createConnection = async () => n8nConnectionSchema.parse((await saveNew()).body);

  it('never returns the key', async () => {
    const created = await saveNew();
    expect(created.statusCode, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ keyHint: '1234', baseUrl: 'http://localhost:5678' });
    const listed = await app.callApi('GET', CONNECTIONS_URL);
    expect(n8nConnectionListSchema.parse(listed.body)).toHaveLength(1);
    expect(JSON.stringify([created.body, listed.body])).not.toContain('n8n-secret');
    expect(
      JSON.stringify(app.database.prepare('SELECT * FROM n8n_connections').all()),
    ).not.toContain('n8n-secret');
  });

  it('asks for the key again when the server changes', async () => {
    const { id } = await createConnection();
    const url = `${CONNECTIONS_URL}/${id}`;
    for (const baseUrl of ['https://ten.app.n8n.cloud', 'https://localhost:5678']) {
      expect(await app.callApi('PUT', url, { name: 'Khác', baseUrl })).toMatchObject({
        statusCode: 400,
        body: { error: { code: 'API_KEY_REQUIRED_FOR_NEW_HOST' } },
      });
    }
    expect(
      await app.callApi('PUT', url, { name: 'Khác', baseUrl: 'http://localhost:5678' }),
    ).toMatchObject({ statusCode: 200, body: { name: 'Khác', keyHint: '1234' } });
    expect(
      await app.callApi('PUT', url, {
        name: 'Khác',
        baseUrl: 'https://ten.app.n8n.cloud',
        apiKey: 'another-long-key-9876',
      }),
    ).toMatchObject({ statusCode: 200, body: { keyHint: '9876' } });
  });

  it('requires a key for a new connection', async () => {
    expect((await saveNew({ apiKey: undefined })).statusCode).toBe(400);
  });

  it('deletes', async () => {
    const { id } = await createConnection();
    expect((await app.callApi('DELETE', `${CONNECTIONS_URL}/${id}`)).statusCode).toBe(204);
    expect((await app.callApi('GET', CONNECTIONS_URL)).body).toEqual([]);
    expect(
      await app.callApi('PUT', `${CONNECTIONS_URL}/${id}`, {
        name: 'x',
        baseUrl: 'http://localhost:5678',
      }),
    ).toMatchObject({ statusCode: 404, body: { error: { code: 'N8N_CONNECTION_NOT_FOUND' } } });
  });
});
