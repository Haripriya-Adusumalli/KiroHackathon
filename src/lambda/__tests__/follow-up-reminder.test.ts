import { handler } from '../follow-up-reminder';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SNSClient } from '@aws-sdk/client-sns';
import { SESClient } from '@aws-sdk/client-ses';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');
jest.mock('@aws-sdk/client-sns');
jest.mock('@aws-sdk/client-ses');
jest.mock('@aws-sdk/client-eventbridge');

const mockDocClient = {
  send: jest.fn(),
} as unknown as DynamoDBDocumentClient;

const mockSnsClient = {
  send: jest.fn(),
} as unknown as SNSClient;

const mockSesClient = {
  send: jest.fn(),
} as unknown as SESClient;

const mockEventBridgeClient = {
  send: jest.fn(),
} as unknown as EventBridgeClient;

// Mock the clients
jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: () => mockDocClient,
  },
  GetCommand: jest.fn(),
  UpdateCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn(() => mockSnsClient),
  PublishCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-ses', () => ({
  SESClient: jest.fn(() => mockSesClient),
  SendEmailCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-eventbridge', () => ({
  EventBridgeClient: jest.fn(() => mockEventBridgeClient),
  PutEventsCommand: jest.fn(),
}));

describe('Follow-up Reminder Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    
    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails';
    process.env.FOLLOWUPS_TABLE_NAME = 'test-followups';
    process.env.USERS_TABLE_NAME = 'test-users';
    process.env.SNS_TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:test-topic';
    process.env.FROM_EMAIL = 'test@example.com';
    process.env.EVENT_BUS_NAME = 'test-events';
  });

  describe('Direct Invocation Events', () => {
    const mockEmail = {
      userId: 'user123',
      emailId: 'email123',
      subject: 'Test Email Subject',
      sender: 'sender@example.com',
      timestamp: '2023-01-01T10:00:00Z',
      isActionable: true,
      classification: 'actionable',
      followUpRequired: true,
      processedAt: '2023-01-01T10:00:00Z',
      deadlines: [],
    };

    const mockFollowUp = {
      emailId: 'email123',
      originalDate: new Date('2023-01-01T10:00:00Z'),
      reminderDate: new Date('2023-01-03T10:00:00Z'),
      status: 'pending',
      reminderCount: 0,
    };

    const mockUser = {
      userId: 'user123',
      email: 'user@example.com',
      givenName: 'John',
      familyName: 'Doe',
      notificationPreferences: {
        emailNotifications: true,
        pushNotifications: true,
        reminderFrequency: 'daily',
      },
    };

    it('should handle 48_hour_followup reminder', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: mockUser });

      // Mock sending email
      mockSesClient.send.mockResolvedValueOnce({});

      // Mock sending push notification
      mockSnsClient.send.mockResolvedValueOnce({});

      // Mock updating follow-up status
      mockDocClient.send.mockResolvedValueOnce({});

      // Mock sending tracking event
      mockEventBridgeClient.send.mockResolvedValueOnce({});

      await handler(event);

      expect(mockDocClient.send).toHaveBeenCalledTimes(4); // get email, get followup, get user, update status
      expect(mockSesClient.send).toHaveBeenCalledTimes(1);
      expect(mockSnsClient.send).toHaveBeenCalledTimes(1);
      expect(mockEventBridgeClient.send).toHaveBeenCalledTimes(1);
    });

    it('should handle daily_reminder type', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 1,
        type: 'daily_reminder' as const,
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: mockUser });

      // Mock sending notifications
      mockSesClient.send.mockResolvedValueOnce({});
      mockSnsClient.send.mockResolvedValueOnce({});

      // Mock updating follow-up status
      mockDocClient.send.mockResolvedValueOnce({});

      // Mock sending tracking event
      mockEventBridgeClient.send.mockResolvedValueOnce({});

      await handler(event);

      expect(mockSesClient.send).toHaveBeenCalledWith(
        expect.objectContaining({
          Message: expect.objectContaining({
            Subject: expect.objectContaining({
              Data: expect.stringContaining('Daily Reminder'),
            }),
          }),
        })
      );
    });

    it('should handle escalation type', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 3,
        type: 'escalation' as const,
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: mockUser });

      // Mock sending notifications
      mockSesClient.send.mockResolvedValueOnce({});
      mockSnsClient.send.mockResolvedValueOnce({});

      // Mock updating follow-up status
      mockDocClient.send.mockResolvedValueOnce({});

      // Mock sending tracking event
      mockEventBridgeClient.send.mockResolvedValueOnce({});

      await handler(event);

      expect(mockSesClient.send).toHaveBeenCalledWith(
        expect.objectContaining({
          Message: expect.objectContaining({
            Subject: expect.objectContaining({
              Data: expect.stringContaining('URGENT: Escalated Follow-up'),
            }),
          }),
        })
      );
    });

    it('should skip notifications when user preferences disable them', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      const userWithDisabledNotifications = {
        ...mockUser,
        notificationPreferences: {
          emailNotifications: false,
          pushNotifications: false,
          reminderFrequency: 'daily',
        },
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: userWithDisabledNotifications });

      // Mock updating follow-up status
      mockDocClient.send.mockResolvedValueOnce({});

      // Mock sending tracking event
      mockEventBridgeClient.send.mockResolvedValueOnce({});

      await handler(event);

      expect(mockSesClient.send).not.toHaveBeenCalled();
      expect(mockSnsClient.send).not.toHaveBeenCalled();
      expect(mockDocClient.send).toHaveBeenCalledTimes(4); // Still updates status
    });

    it('should handle missing data gracefully', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      // Mock missing email
      mockDocClient.send.mockResolvedValueOnce({ Item: null });

      await handler(event);

      expect(mockSesClient.send).not.toHaveBeenCalled();
      expect(mockSnsClient.send).not.toHaveBeenCalled();
    });
  });

  describe('API Gateway Events', () => {
    const createApiEvent = (
      method: string,
      path: string,
      userId: string,
      pathParameters?: Record<string, string>,
      body?: string
    ): APIGatewayProxyEvent => ({
      httpMethod: method,
      path,
      pathParameters: pathParameters || null,
      queryStringParameters: null,
      headers: {},
      multiValueHeaders: {},
      requestContext: {
        requestId: 'test-request-id',
        stage: 'test',
        resourceId: 'test-resource',
        httpMethod: method,
        resourcePath: path,
        accountId: '123456789012',
        apiId: 'test-api',
        protocol: 'HTTP/1.1',
        requestTime: '01/Jan/2023:00:00:00 +0000',
        requestTimeEpoch: 1672531200,
        identity: {
          sourceIp: '127.0.0.1',
          userAgent: 'test-agent',
        } as any,
        authorizer: {
          claims: {
            sub: userId,
          },
        },
      } as any,
      body,
      isBase64Encoded: false,
      multiValueQueryStringParameters: null,
      stageVariables: null,
      resource: '',
    });

    it('should handle CORS preflight request', async () => {
      const event = createApiEvent('OPTIONS', '/reminders', 'user123');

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
      const event = createApiEvent('GET', '/reminders', '');
      event.requestContext.authorizer = null;

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 401,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Unauthorized: No user ID found' }),
      });
    });

    it('should handle manual reminder request', async () => {
      const mockEmail = {
        userId: 'user123',
        emailId: 'email123',
        subject: 'Test Email',
        sender: 'sender@example.com',
        timestamp: '2023-01-01T10:00:00Z',
        isActionable: true,
        classification: 'actionable',
        followUpRequired: true,
        processedAt: '2023-01-01T10:00:00Z',
        deadlines: [],
      };

      const mockFollowUp = {
        emailId: 'email123',
        originalDate: new Date('2023-01-01T10:00:00Z'),
        reminderDate: new Date('2023-01-03T10:00:00Z'),
        status: 'pending',
        reminderCount: 0,
      };

      const mockUser = {
        userId: 'user123',
        email: 'user@example.com',
        givenName: 'John',
        familyName: 'Doe',
        notificationPreferences: {
          emailNotifications: true,
          pushNotifications: true,
          reminderFrequency: 'daily',
        },
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: mockUser });

      // Mock sending notifications
      mockSesClient.send.mockResolvedValueOnce({});
      mockSnsClient.send.mockResolvedValueOnce({});

      // Mock updating follow-up status
      mockDocClient.send.mockResolvedValueOnce({});

      // Mock sending tracking event
      mockEventBridgeClient.send.mockResolvedValueOnce({});

      const event = createApiEvent(
        'POST',
        '/reminders/email123',
        'user123',
        { emailId: 'email123' },
        JSON.stringify({ type: '48_hour_followup' })
      );

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.any(Object),
        body: JSON.stringify({
          success: true,
          data: { message: 'Manual reminder sent successfully' },
        }),
      });
    });

    it('should get reminder history', async () => {
      const event = createApiEvent('GET', '/reminders', 'user123');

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

    it('should return 405 for unsupported methods', async () => {
      const event = createApiEvent('DELETE', '/reminders', 'user123');

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 405,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Method not allowed' }),
      });
    });
  });

  describe('Content Generation', () => {
    it('should generate appropriate content for different reminder types', async () => {
      // This tests the generateReminderContent function indirectly
      // by checking the email content sent via SES
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      const mockEmail = {
        userId: 'user123',
        emailId: 'email123',
        subject: 'Action Required: Test Email',
        sender: 'sender@example.com',
        timestamp: '2023-01-01T10:00:00Z',
        isActionable: true,
        classification: 'actionable',
        followUpRequired: true,
        processedAt: '2023-01-01T10:00:00Z',
        deadlines: [],
      };

      const mockFollowUp = {
        emailId: 'email123',
        originalDate: new Date('2023-01-01T10:00:00Z'),
        reminderDate: new Date('2023-01-03T10:00:00Z'),
        status: 'pending',
        reminderCount: 0,
      };

      const mockUser = {
        userId: 'user123',
        email: 'user@example.com',
        givenName: 'John',
        familyName: 'Doe',
        notificationPreferences: {
          emailNotifications: true,
          pushNotifications: false,
          reminderFrequency: 'daily',
        },
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: mockUser });

      // Mock sending email
      mockSesClient.send.mockResolvedValueOnce({});

      // Mock updating follow-up status
      mockDocClient.send.mockResolvedValueOnce({});

      // Mock sending tracking event
      mockEventBridgeClient.send.mockResolvedValueOnce({});

      await handler(event);

      expect(mockSesClient.send).toHaveBeenCalledWith(
        expect.objectContaining({
          Message: expect.objectContaining({
            Subject: expect.objectContaining({
              Data: expect.stringContaining('Follow-up Reminder'),
            }),
            Body: expect.objectContaining({
              Html: expect.objectContaining({
                Data: expect.stringContaining('Follow-up Reminder'),
              }),
            }),
          }),
        })
      );
    });
  });

  describe('Error Handling', () => {
    it('should handle DynamoDB errors gracefully', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      mockDocClient.send.mockRejectedValueOnce(new Error('DynamoDB error'));

      await expect(handler(event)).rejects.toThrow('DynamoDB error');
    });

    it('should handle SES errors gracefully', async () => {
      const event = {
        emailId: 'email123',
        userId: 'user123',
        reminderCount: 0,
        type: '48_hour_followup' as const,
      };

      const mockEmail = {
        userId: 'user123',
        emailId: 'email123',
        subject: 'Test Email',
        sender: 'sender@example.com',
        timestamp: '2023-01-01T10:00:00Z',
        isActionable: true,
        classification: 'actionable',
        followUpRequired: true,
        processedAt: '2023-01-01T10:00:00Z',
        deadlines: [],
      };

      const mockFollowUp = {
        emailId: 'email123',
        originalDate: new Date('2023-01-01T10:00:00Z'),
        reminderDate: new Date('2023-01-03T10:00:00Z'),
        status: 'pending',
        reminderCount: 0,
      };

      const mockUser = {
        userId: 'user123',
        email: 'user@example.com',
        givenName: 'John',
        familyName: 'Doe',
        notificationPreferences: {
          emailNotifications: true,
          pushNotifications: false,
          reminderFrequency: 'daily',
        },
      };

      // Mock getting email, follow-up, and user
      mockDocClient.send
        .mockResolvedValueOnce({ Item: mockEmail })
        .mockResolvedValueOnce({ Item: mockFollowUp })
        .mockResolvedValueOnce({ Item: mockUser });

      // Mock SES error
      mockSesClient.send.mockRejectedValueOnce(new Error('SES error'));

      await expect(handler(event)).rejects.toThrow('SES error');
    });
  });
});