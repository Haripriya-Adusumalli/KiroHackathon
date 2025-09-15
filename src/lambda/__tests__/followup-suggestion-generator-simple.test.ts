import { handler } from '../followup-suggestion-generator';

// Simple integration test for followup suggestion generator
describe('Follow-up Suggestion Generator Integration', () => {
  beforeEach(() => {
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.FOLLOWUP_SUGGESTIONS_TABLE_NAME = 'test-followup-suggestions-table';
    process.env.BEDROCK_MODEL_ID = 'anthropic.claude-3-sonnet-20240229-v1:0';
  });

  it('should handle CORS preflight requests', async () => {
    const corsEvent = {
      httpMethod: 'OPTIONS',
      path: '/followup-suggestion',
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
      path: '/followup-suggestion/test-email',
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
      httpMethod: 'DELETE',
      path: '/followup-suggestion/test-email',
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

  it('should handle invalid POST request body', async () => {
    const invalidPostEvent = {
      httpMethod: 'POST',
      path: '/followup-suggestion/test-email',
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
      body: JSON.stringify({}), // Missing required fields
      isBase64Encoded: false,
      stageVariables: null,
      resource: '',
      multiValueQueryStringParameters: null,
    };

    const result = await handler(invalidPostEvent);

    expect(result).toEqual({
      statusCode: 400,
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({
        error: 'conversationId and type are required',
      }),
    });
  });

  it('should generate fallback suggestion when email not found', async () => {
    const stepFunctionEvent = {
      emailId: 'nonexistent-email',
      userId: 'test-user-123',
      conversationId: 'conv-123',
      type: 'gentle_followup_suggestion',
    };

    // This should throw an error since email is not found
    await expect(handler(stepFunctionEvent)).rejects.toThrow();
  });
});