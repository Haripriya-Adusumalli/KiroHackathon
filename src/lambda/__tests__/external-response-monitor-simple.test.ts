import { handler } from '../external-response-monitor';

// Simple integration test for external response monitor
describe('External Response Monitor Integration', () => {
  beforeEach(() => {
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.EXTERNAL_RESPONSE_TABLE_NAME = 'test-external-response-table';
  });

  it('should handle CORS preflight requests', async () => {
    const corsEvent = {
      httpMethod: 'OPTIONS',
      path: '/external-response',
      pathParameters: null,
      queryStringParameters: null,
      headers: {},
      multiValueHeaders: {},
      requestContext: {} as any,
      body: null,
      isBase64Encoded: false,
      stageVariables: null,
      resource: '',
      multiValueQueryStringParameters: null,
    };

    const result = await handler(corsEvent);

    expect(result).toEqual({
      statusCode: 200,
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      }),
      body: '',
    });
  });

  it('should handle unauthorized requests', async () => {
    const unauthorizedEvent = {
      httpMethod: 'GET',
      path: '/external-response/test-email',
      pathParameters: { emailId: 'test-email' },
      queryStringParameters: null,
      headers: {},
      multiValueHeaders: {},
      requestContext: {
        authorizer: null,
      } as any,
      body: null,
      isBase64Encoded: false,
      stageVariables: null,
      resource: '',
      multiValueQueryStringParameters: null,
    };

    const result = await handler(unauthorizedEvent);

    expect(result).toEqual({
      statusCode: 401,
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({
        error: 'Unauthorized: No user ID found',
      }),
    });
  });

  it('should handle unsupported HTTP methods', async () => {
    const unsupportedEvent = {
      httpMethod: 'PATCH',
      path: '/external-response/test-email',
      pathParameters: { emailId: 'test-email' },
      queryStringParameters: null,
      headers: {},
      multiValueHeaders: {},
      requestContext: {
        authorizer: {
          claims: {
            sub: 'test-user-123',
          },
        },
      } as any,
      body: null,
      isBase64Encoded: false,
      stageVariables: null,
      resource: '',
      multiValueQueryStringParameters: null,
    };

    const result = await handler(unsupportedEvent);

    expect(result).toEqual({
      statusCode: 405,
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({
        error: 'Method not allowed',
      }),
    });
  });
});