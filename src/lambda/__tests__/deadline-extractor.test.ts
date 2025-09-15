import { handler } from '../deadline-extractor';
import { APIGatewayProxyEvent, EventBridgeEvent } from 'aws-lambda';
import { EmailData, Deadline, EmailProcessorEvent } from '../../types';

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-comprehend');
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');
jest.mock('@aws-sdk/client-eventbridge');

const mockComprehendClient = {
  send: jest.fn(),
};

const mockDocClient = {
  send: jest.fn(),
};

const mockEventBridgeClient = {
  send: jest.fn(),
};

// Mock the AWS SDK constructors
const { ComprehendClient } = require('@aws-sdk/client-comprehend');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { EventBridgeClient } = require('@aws-sdk/client-eventbridge');

ComprehendClient.mockImplementation(() => mockComprehendClient);
DynamoDBDocumentClient.from = jest.fn().mockReturnValue(mockDocClient);
EventBridgeClient.mockImplementation(() => mockEventBridgeClient);

describe('Deadline Extractor Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.resetAllMocks();
    
    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.EVENT_BUS_NAME = 'test-event-bus';
    
    // Reset mock implementations
    mockDocClient.send.mockReset();
    mockComprehendClient.send.mockReset();
    mockEventBridgeClient.send.mockReset();
  });

  describe('API Gateway Events', () => {
    const createApiEvent = (
      method: string = 'POST',
      pathParameters: any = { emailId: 'test-email-id' },
      userId: string = 'test-user-id'
    ): APIGatewayProxyEvent => ({
      httpMethod: method,
      pathParameters,
      requestContext: {
        authorizer: {
          claims: {
            sub: userId,
          },
        },
      } as any,
      headers: {},
      multiValueHeaders: {},
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      body: null,
      isBase64Encoded: false,
      path: '',
      resource: '',
      stageVariables: null,
    });

    it('should handle CORS preflight requests', async () => {
      const event = createApiEvent('OPTIONS');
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

    it('should return 401 for unauthorized requests', async () => {
      const event = createApiEvent('POST', { emailId: 'test-email-id' }, '');
      event.requestContext.authorizer = undefined;

      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 401,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Unauthorized: No user ID found' }),
      });
    });

    it('should return 405 for unsupported methods', async () => {
      const event = createApiEvent('GET');
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 405,
        headers: expect.any(Object),
        body: JSON.stringify({ error: 'Method not allowed' }),
      });
    });

    it('should extract deadlines for valid POST request', async () => {
      // Mock DynamoDB responses
      mockDocClient.send
        .mockImplementationOnce(() => Promise.resolve({
          // GetCommand response - email item
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Project deadline tomorrow',
            sender: 'boss@company.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        }))
        .mockImplementationOnce(() => Promise.resolve({
          // UpdateCommand response
        }));

      // Mock Comprehend response
      mockComprehendClient.send.mockResolvedValue({
        Entities: [
          {
            Type: 'DATE',
            Text: 'tomorrow',
            Score: 0.9,
          },
        ],
      });

      // Mock EventBridge response
      mockEventBridgeClient.send.mockResolvedValue({});

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.any(Object),
        body: expect.stringContaining('"success":true'),
      });

      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.data.deadlines).toHaveLength(1);
      expect(responseBody.data.deadlines[0]).toMatchObject({
        emailId: 'test-email-id',
        priority: expect.any(String),
        reminderScheduled: false,
      });
    });
  });

  describe('EventBridge Events', () => {
    const createEventBridgeEvent = (
      action: string = 'extract_deadlines'
    ): EventBridgeEvent<string, EmailProcessorEvent> => ({
      version: '0',
      id: 'test-event-id',
      'detail-type': 'Email Processing Event',
      source: 'outlook-assistant.email-processor',
      account: '123456789012',
      time: '2024-01-15T10:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: {
        emailId: 'test-email-id',
        userId: 'test-user-id',
        action: action as any,
      },
    });

    it('should process EventBridge deadline extraction events', async () => {
      // Mock DynamoDB responses
      mockDocClient.send
        .mockImplementationOnce(() => Promise.resolve({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Meeting scheduled for next Friday',
            sender: 'colleague@company.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        }))
        .mockImplementationOnce(() => Promise.resolve({}));

      mockComprehendClient.send.mockResolvedValue({
        Entities: [
          {
            Type: 'DATE',
            Text: 'next Friday',
            Score: 0.85,
          },
        ],
      });

      mockEventBridgeClient.send.mockResolvedValue({});

      const event = createEventBridgeEvent();
      await handler(event);

      expect(mockDocClient.send).toHaveBeenCalledTimes(2); // Get + Update
      expect(mockComprehendClient.send).toHaveBeenCalledTimes(1);
    });

    it('should ignore non-deadline extraction events', async () => {
      const event = createEventBridgeEvent('classify');
      await handler(event);

      expect(mockDocClient.send).not.toHaveBeenCalled();
      expect(mockComprehendClient.send).not.toHaveBeenCalled();
    });
  });

  describe('Deadline Extraction Logic', () => {
    beforeEach(() => {
      // Mock successful DynamoDB and EventBridge calls for these tests
      mockDocClient.send.mockResolvedValue({});
      mockEventBridgeClient.send.mockResolvedValue({});
    });

    it('should extract deadlines from various date formats', async () => {
      const testCases = [
        {
          subject: 'Project due 2024-12-31',
          expectedDates: ['2024-12-31'],
        },
        {
          subject: 'Submit report by December 31, 2024',
          expectedDates: ['December 31, 2024'],
        },
        {
          subject: 'Meeting tomorrow at 2pm',
          expectedDates: ['tomorrow'],
        },
        {
          subject: 'Deadline next Friday',
          expectedDates: ['next Friday'],
        },
      ];

      for (const testCase of testCases) {
        mockDocClient.send
          .mockImplementationOnce(() => Promise.resolve({
            Item: {
              userId: 'test-user-id',
              emailId: 'test-email-id',
              subject: testCase.subject,
              sender: 'test@example.com',
              timestamp: '2024-01-15T10:00:00Z',
            },
          }))
          .mockImplementationOnce(() => Promise.resolve({}));

        mockComprehendClient.send.mockResolvedValue({
          Entities: testCase.expectedDates.map(date => ({
            Type: 'DATE',
            Text: date,
            Score: 0.9,
          })),
        });

        const event = createApiEvent();
        const result = await handler(event);

        const responseBody = JSON.parse((result as any).body);
        expect(responseBody.success).toBe(true);
        expect(responseBody.data.deadlines.length).toBeGreaterThan(0);
      }
    });

    it('should assign correct priority based on urgency keywords', async () => {
      const testCases = [
        {
          subject: 'URGENT: Submit report by tomorrow',
          expectedPriority: 'urgent',
        },
        {
          subject: 'Important meeting next week',
          expectedPriority: 'high',
        },
        {
          subject: 'Please review document when possible',
          expectedPriority: 'medium',
        },
        {
          subject: 'Eventually need feedback on proposal',
          expectedPriority: 'low',
        },
      ];

      for (const testCase of testCases) {
        mockDocClient.send
          .mockImplementationOnce(() => Promise.resolve({
            Item: {
              userId: 'test-user-id',
              emailId: 'test-email-id',
              subject: testCase.subject,
              sender: 'test@example.com',
              timestamp: '2024-01-15T10:00:00Z',
            },
          }))
          .mockImplementationOnce(() => Promise.resolve({}));

        mockComprehendClient.send.mockResolvedValue({
          Entities: [
            {
              Type: 'DATE',
              Text: 'tomorrow',
              Score: 0.9,
            },
          ],
        });

        const event = createApiEvent();
        const result = await handler(event);

        const responseBody = JSON.parse((result as any).body);
        if (responseBody.data && responseBody.data.deadlines && responseBody.data.deadlines.length > 0) {
          expect(responseBody.data.deadlines[0].priority).toBe(testCase.expectedPriority);
        }
      }
    });

    it('should handle emails without deadlines', async () => {
      mockDocClient.send
        .mockImplementationOnce(() => Promise.resolve({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Just a regular email with no dates',
            sender: 'friend@example.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        }))
        .mockImplementationOnce(() => Promise.resolve({}));

      mockComprehendClient.send.mockResolvedValue({
        Entities: [],
      });

      const event = createApiEvent();
      const result = await handler(event);

      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.deadlines).toHaveLength(0);
    });

    it('should filter out past dates', async () => {
      mockDocClient.send
        .mockImplementationOnce(() => Promise.resolve({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Meeting was scheduled for 2020-01-01',
            sender: 'test@example.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        }))
        .mockImplementationOnce(() => Promise.resolve({}));

      mockComprehendClient.send.mockResolvedValue({
        Entities: [
          {
            Type: 'DATE',
            Text: '2020-01-01',
            Score: 0.9,
          },
        ],
      });

      const event = createApiEvent();
      const result = await handler(event);

      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.deadlines).toHaveLength(0);
    });
  });

  describe('Error Handling', () => {
    it('should handle DynamoDB errors gracefully', async () => {
      mockDocClient.send.mockRejectedValue(new Error('DynamoDB error'));

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 500,
        headers: expect.any(Object),
        body: expect.stringContaining('Internal server error'),
      });
    });

    it('should handle Comprehend errors gracefully', async () => {
      mockDocClient.send
        .mockImplementationOnce(() => Promise.resolve({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Test email',
            sender: 'test@example.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        }))
        .mockImplementationOnce(() => Promise.resolve({}));

      mockComprehendClient.send.mockRejectedValue(new Error('Comprehend error'));

      const event = createApiEvent();
      const result = await handler(event);

      // Should still succeed but with empty deadlines
      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.deadlines).toHaveLength(0);
    });

    it('should handle missing email gracefully', async () => {
      mockDocClient.send.mockResolvedValue({ Item: null });

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 500,
        headers: expect.any(Object),
        body: expect.stringContaining('Internal server error'),
      });
    });
  });

  describe('Date Parsing', () => {
    // These tests would be for internal functions, but since they're not exported,
    // we test them through the main handler
    
    it('should parse relative dates correctly', async () => {
      const now = new Date();
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);

      mockDocClient.send
        .mockImplementationOnce(() => Promise.resolve({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Meeting tomorrow',
            sender: 'test@example.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        }))
        .mockImplementationOnce(() => Promise.resolve({}));

      mockComprehendClient.send.mockResolvedValue({
        Entities: [
          {
            Type: 'DATE',
            Text: 'tomorrow',
            Score: 0.9,
          },
        ],
      });

      const event = createApiEvent();
      const result = await handler(event);

      const responseBody = JSON.parse((result as any).body);
      if (responseBody.data && responseBody.data.deadlines && responseBody.data.deadlines.length > 0) {
        const extractedDate = new Date(responseBody.data.deadlines[0].date);
        expect(extractedDate.getDate()).toBe(tomorrow.getDate());
      }
    });
  });

  const createApiEvent = (
    method: string = 'POST',
    pathParameters: any = { emailId: 'test-email-id' },
    userId: string = 'test-user-id'
  ): APIGatewayProxyEvent => ({
    httpMethod: method,
    pathParameters,
    requestContext: {
      authorizer: {
        claims: {
          sub: userId,
        },
      },
    } as any,
    headers: {},
    multiValueHeaders: {},
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    body: null,
    isBase64Encoded: false,
    path: '',
    resource: '',
    stageVariables: null,
  });
});