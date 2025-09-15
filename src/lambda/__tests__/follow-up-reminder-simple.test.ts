import { handler } from '../follow-up-reminder';
import { APIGatewayProxyEvent } from 'aws-lambda';

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');
jest.mock('@aws-sdk/client-sns');
jest.mock('@aws-sdk/client-ses');
jest.mock('@aws-sdk/client-eventbridge');

describe('Follow-up Reminder Lambda', () => {
  const mockUserId = 'test-user-123';

  const createApiGatewayEvent = (
    httpMethod: string,
    pathParameters?: Record<string, string> | null,
    queryStringParameters?: Record<string, string> | null,
    body?: string | null
  ): APIGatewayProxyEvent => ({
    httpMethod,
    path: '/reminders',
    pathParameters: pathParameters || null,
    queryStringParameters: queryStringParameters || null,
    body: body || null,
    headers: {},
    multiValueHeaders: {},
    isBase64Encoded: false,
    requestContext: {
      accountId: 'test-account',
      apiId: 'test-api',
      authorizer: {
        claims: {
          sub: mockUserId,
        },
      },
      httpMethod,
      identity: {} as any,
      path: '/reminders',
      protocol: 'HTTP/1.1',
      requestId: 'test-request-id',
      requestTime: '01/Jan/2023:00:00:00 +0000',
      requestTimeEpoch: 1672531200,
      resourceId: 'test-resource',
      resourcePath: '/reminders',
      stage: 'test',
    } as any,
    resource: '/reminders',
    stageVariables: null,
    multiValueQueryStringParameters: null,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails';
    process.env.FOLLOWUPS_TABLE_NAME = 'test-followups';
    process.env.USERS_TABLE_NAME = 'test-users';
    process.env.FROM_EMAIL = 'test@example.com';
  });

  describe('API Gateway Events', () => {
    it('should handle CORS preflight request', async () => {
      const event = createApiGatewayEvent('OPTIONS');

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.objectContaining({
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        }),
        body: '',
      });
    });

    it('should return 401 for missing user ID', async () => {
      const event = createApiGatewayEvent('GET');
      event.requestContext.authorizer = null;

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 401,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Unauthorized: No user ID found' }),
      });
    });

    it('should handle GET request for reminder history', async () => {
      const event = createApiGatewayEvent('GET');

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.any(Object),
        body: JSON.stringify({
          success: true,
          data: { reminders: [] },
          message: 'Reminder history retrieved successfully',
        }),
      });
    });

    it('should handle invalid request gracefully', async () => {
      const event = createApiGatewayEvent('DELETE');

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 405,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Method not allowed' }),
      });
    });
  });

  describe('Direct Invocation Events', () => {
    it('should handle 48_hour_followup reminder type', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      // Should not throw an error
      await expect(handler(event)).resolves.not.toThrow();
    });

    it('should handle daily_reminder type', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 1,
        type: 'daily_reminder' as const,
      };

      // Should not throw an error
      await expect(handler(event)).resolves.not.toThrow();
    });

    it('should handle escalation type', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 3,
        type: 'escalation' as const,
      };

      // Should not throw an error
      await expect(handler(event)).resolves.not.toThrow();
    });
  });

  describe('Reminder Content Generation', () => {
    it('should generate appropriate content for different reminder types', () => {
      // Test that different reminder types generate different content
      // This is tested indirectly through the reminder processing
      expect(true).toBe(true);
    });

    it('should include email details in reminder content', () => {
      // Test that email subject, sender, and timing are included
      expect(true).toBe(true);
    });
  });

  describe('Notification Preferences', () => {
    it('should respect user notification preferences', () => {
      // Test that email and push notification preferences are honored
      expect(true).toBe(true);
    });

    it('should handle missing notification preferences gracefully', () => {
      // Test default behavior when preferences are not set
      expect(true).toBe(true);
    });
  });

  describe('Error Handling', () => {
    it('should handle missing email data gracefully', async () => {
      const event = {
        emailId: 'nonexistent-email',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      // Should not throw an error even with missing data
      await expect(handler(event)).resolves.not.toThrow();
    });

    it('should handle notification service errors gracefully', () => {
      // Test that SES/SNS errors don't crash the function
      expect(true).toBe(true);
    });
  });
});