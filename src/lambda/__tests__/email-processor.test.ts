import { handler } from '../email-processor';
import { APIGatewayProxyEvent, EventBridgeEvent } from 'aws-lambda';
import { EmailProcessorEvent, EmailData, UserItem } from '../../types';

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');
jest.mock('@aws-sdk/client-secrets-manager');
jest.mock('@aws-sdk/client-s3');

// Mock fetch for Microsoft Graph API calls
global.fetch = jest.fn();

describe('Email Processor Lambda', () => {
  const mockUserId = 'test-user-123';
  const mockEmailId = 'test-email-456';
  const mockAccessToken = 'mock-access-token';

  const createApiGatewayEvent = (
    httpMethod: string,
    pathParameters?: Record<string, string> | null,
    queryStringParameters?: Record<string, string> | null,
    body?: string | null
  ): APIGatewayProxyEvent => ({
    httpMethod,
    path: '/emails',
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
      path: '/emails',
      protocol: 'HTTP/1.1',
      requestId: 'test-request-id',
      requestTime: '01/Jan/2023:00:00:00 +0000',
      requestTimeEpoch: 1672531200,
      resourceId: 'test-resource',
      resourcePath: '/emails',
      stage: 'test',
    },
    resource: '/emails',
    stageVariables: null,
    multiValueQueryStringParameters: null,
  });

  const mockUser: UserItem = {
    userId: mockUserId,
    email: 'test@example.com',
    givenName: 'Test',
    familyName: 'User',
    microsoftAccessToken: mockAccessToken,
    microsoftRefreshToken: 'mock-refresh-token',
    microsoftTokenExpiry: new Date(Date.now() + 3600000).toISOString(),
    configuration: {
      apiCredentials: {
        clientId: 'test-client-id',
        tenantId: 'test-tenant-id',
        scopes: ['https://graph.microsoft.com/Mail.Read'],
      },
      preferences: {
        summaryThreshold: 500,
        reminderIntervals: [24, 48, 72],
        notificationTypes: ['deadline_reminder'],
        classificationSensitivity: 0.7,
      },
      privacy: {
        localProcessingOnly: false,
        dataRetentionDays: 90,
        encryptLocalStorage: true,
      },
    },
    createdAt: '2023-01-01T00:00:00Z',
    updatedAt: '2023-01-01T00:00:00Z',
  };

  const mockOutlookEmail = {
    id: mockEmailId,
    subject: 'Test Email Subject',
    body: {
      content: 'This is a test email body with some content.',
      contentType: 'html',
    },
    bodyPreview: 'This is a test email body...',
    from: {
      emailAddress: {
        name: 'Sender Name',
        address: 'sender@example.com',
      },
    },
    toRecipients: [
      {
        emailAddress: {
          name: 'Test User',
          address: 'test@example.com',
        },
      },
    ],
    receivedDateTime: '2023-12-01T10:00:00Z',
    hasAttachments: false,
    attachments: [],
  };

  const mockEmailData: EmailData = {
    id: mockEmailId,
    subject: 'Test Email Subject',
    body: 'This is a test email body with some content.',
    sender: 'sender@example.com',
    recipients: ['test@example.com'],
    timestamp: new Date('2023-12-01T10:00:00Z'),
    attachments: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Mock DynamoDB operations
    const mockDocClient = {
      send: jest.fn(),
    };

    // Mock successful DynamoDB operations
    mockDocClient.send.mockImplementation((command) => {
      if (command.constructor.name === 'GetCommand') {
        if (command.input.TableName?.includes('users')) {
          return Promise.resolve({ Item: mockUser });
        }
        return Promise.resolve({ Item: null });
      }
      if (command.constructor.name === 'PutCommand') {
        return Promise.resolve({});
      }
      if (command.constructor.name === 'QueryCommand') {
        return Promise.resolve({ Items: [], LastEvaluatedKey: undefined });
      }
      return Promise.resolve({});
    });

    // Mock fetch for Microsoft Graph API
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/me/messages/')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockOutlookEmail),
        });
      }
      if (url.includes('/me/messages')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ value: [mockOutlookEmail] }),
        });
      }
      return Promise.reject(new Error('Unexpected URL'));
    });

    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.USERS_TABLE_NAME = 'test-users-table';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.ATTACHMENTS_BUCKET_NAME = 'test-attachments-bucket';
  });

  describe('API Gateway Events', () => {

    test('should handle CORS preflight request', async () => {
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

    test('should return 401 for unauthorized request', async () => {
      const event = createApiGatewayEvent('GET');
      event.requestContext.authorizer = undefined;
      
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 401,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Unauthorized: No user ID found' }),
      });
    });

    test('should get user emails', async () => {
      const event = createApiGatewayEvent('GET', undefined, { limit: '10' });
      const result = await handler(event);

      expect(result?.statusCode).toBe(200);
      const body = JSON.parse(result?.body || '{}');
      expect(body.success).toBe(true);
      expect(body.data).toHaveProperty('emails');
    });

    test('should get specific processed email', async () => {
      const event = createApiGatewayEvent('GET', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(404); // No email found in mock
    });

    test('should process specific email', async () => {
      const event = createApiGatewayEvent('POST', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(200);
      const body = JSON.parse(result?.body || '{}');
      expect(body.success).toBe(true);
      expect(body.data).toHaveProperty('originalEmail');
      expect(body.data.originalEmail.id).toBe(mockEmailId);
    });

    test('should sync emails from Microsoft Graph', async () => {
      const event = createApiGatewayEvent('POST', undefined, undefined, 
        JSON.stringify({ limit: 5, processImmediately: true })
      );
      const result = await handler(event);

      expect(result?.statusCode).toBe(200);
      const body = JSON.parse(result?.body || '{}');
      expect(body.success).toBe(true);
      expect(body.data.syncedCount).toBe(1);
      expect(body.data.processedCount).toBe(1);
    });

    test('should handle method not allowed', async () => {
      const event = createApiGatewayEvent('DELETE');
      const result = await handler(event);

      expect(result?.statusCode).toBe(405);
      const body = JSON.parse(result?.body || '{}');
      expect(body.error).toBe('Method not allowed');
    });
  });

  describe('EventBridge Events', () => {
    const createEventBridgeEvent = (action: string): EventBridgeEvent<string, EmailProcessorEvent> => ({
      version: '0',
      id: 'test-event-id',
      'detail-type': 'Email Processing Event',
      source: 'outlook-assistant.email-processor',
      account: 'test-account',
      time: '2023-12-01T10:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: {
        emailId: mockEmailId,
        userId: mockUserId,
        action: action as any,
      },
    });

    test('should handle process action', async () => {
      const event = createEventBridgeEvent('process');
      
      // Should not throw an error
      await expect(handler(event)).resolves.toBeUndefined();
    });

    test('should handle classify action', async () => {
      const event = createEventBridgeEvent('classify');
      
      // Should not throw an error and log delegation message
      await expect(handler(event)).resolves.toBeUndefined();
    });

    test('should handle summarize action', async () => {
      const event = createEventBridgeEvent('summarize');
      
      // Should not throw an error and log delegation message
      await expect(handler(event)).resolves.toBeUndefined();
    });

    test('should handle extract_deadlines action', async () => {
      const event = createEventBridgeEvent('extract_deadlines');
      
      // Should not throw an error and log delegation message
      await expect(handler(event)).resolves.toBeUndefined();
    });

    test('should handle unknown action', async () => {
      const event = createEventBridgeEvent('unknown_action');
      
      // Should not throw an error but log warning
      await expect(handler(event)).resolves.toBeUndefined();
    });
  });

  describe('Error Handling', () => {
    test('should handle Microsoft Graph API errors', async () => {
      (global.fetch as jest.Mock).mockImplementationOnce(() =>
        Promise.resolve({
          ok: false,
          status: 401,
          text: () => Promise.resolve('Unauthorized'),
        })
      );

      const event = createApiGatewayEvent('POST', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(500);
      const body = JSON.parse(result?.body || '{}');
      expect(body.error).toBe('Internal server error');
    });

    test('should handle user not found error', async () => {
      const mockDocClient = {
        send: jest.fn().mockResolvedValue({ Item: null }),
      };

      const event = createApiGatewayEvent('POST', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(500);
    });

    test('should handle network errors', async () => {
      (global.fetch as jest.Mock).mockImplementationOnce(() =>
        Promise.reject(new Error('Network error'))
      );

      const event = createApiGatewayEvent('POST', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(500);
      const body = JSON.parse(result?.body || '{}');
      expect(body.error).toBe('Internal server error');
    });
  });

  describe('Email Data Conversion', () => {
    test('should convert Outlook email to EmailData format', async () => {
      const event = createApiGatewayEvent('POST', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(200);
      const body = JSON.parse(result?.body || '{}');
      const emailData = body.data.originalEmail;

      expect(emailData.id).toBe(mockEmailId);
      expect(emailData.subject).toBe('Test Email Subject');
      expect(emailData.sender).toBe('sender@example.com');
      expect(emailData.recipients).toEqual(['test@example.com']);
      expect(emailData.attachments).toEqual([]);
    });

    test('should handle emails with attachments', async () => {
      const emailWithAttachments = {
        ...mockOutlookEmail,
        hasAttachments: true,
        attachments: [
          {
            id: 'attachment-1',
            name: 'document.pdf',
            contentType: 'application/pdf',
            size: 1024,
            downloadUrl: 'https://graph.microsoft.com/attachment-url',
          },
        ],
      };

      (global.fetch as jest.Mock).mockImplementationOnce(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve(emailWithAttachments),
        })
      );

      const event = createApiGatewayEvent('POST', { emailId: mockEmailId });
      const result = await handler(event);

      expect(result?.statusCode).toBe(200);
      const body = JSON.parse(result?.body || '{}');
      const emailData = body.data.originalEmail;

      expect(emailData.attachments).toHaveLength(1);
      expect(emailData.attachments[0].name).toBe('document.pdf');
      expect(emailData.attachments[0].contentType).toBe('application/pdf');
    });
  });
});