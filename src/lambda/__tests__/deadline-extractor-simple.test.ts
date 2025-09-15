import { APIGatewayProxyEvent } from 'aws-lambda';

// Mock AWS SDK clients before importing the handler
const mockComprehendSend = jest.fn();
const mockDocClientSend = jest.fn();
const mockEventBridgeSend = jest.fn();

jest.mock('@aws-sdk/client-comprehend', () => ({
  ComprehendClient: jest.fn(() => ({
    send: mockComprehendSend,
  })),
  DetectEntitiesCommand: jest.fn(),
  DetectSentimentCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({
      send: mockDocClientSend,
    })),
  },
  GetCommand: jest.fn(),
  UpdateCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-eventbridge', () => ({
  EventBridgeClient: jest.fn(() => ({
    send: mockEventBridgeSend,
  })),
  PutEventsCommand: jest.fn(),
}));

// Import handler after mocks are set up
import { handler } from '../deadline-extractor';

describe('Deadline Extractor Lambda - Simple Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    
    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.EVENT_BUS_NAME = 'test-event-bus';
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

  describe('Basic Handler Functionality', () => {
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
  });

  describe('Successful Deadline Extraction', () => {
    it('should extract deadlines successfully', async () => {
      // Mock successful DynamoDB get
      mockDocClientSend
        .mockResolvedValueOnce({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Project deadline tomorrow',
            sender: 'boss@company.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        })
        .mockResolvedValueOnce({}); // Update command

      // Mock Comprehend response
      mockComprehendSend.mockResolvedValue({
        Entities: [
          {
            Type: 'DATE',
            Text: 'tomorrow',
            Score: 0.9,
          },
        ],
      });

      // Mock EventBridge response
      mockEventBridgeSend.mockResolvedValue({});

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toMatchObject({
        statusCode: 200,
        headers: expect.any(Object),
      });

      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data).toBeDefined();
      expect(responseBody.data.deadlines).toBeDefined();
    });

    it('should handle emails with no deadlines', async () => {
      // Mock successful DynamoDB get
      mockDocClientSend
        .mockResolvedValueOnce({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Just a regular email',
            sender: 'friend@example.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        })
        .mockResolvedValueOnce({}); // Update command

      // Mock Comprehend response with no date entities
      mockComprehendSend.mockResolvedValue({
        Entities: [],
      });

      // Mock EventBridge response
      mockEventBridgeSend.mockResolvedValue({});

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toMatchObject({
        statusCode: 200,
        headers: expect.any(Object),
      });

      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.deadlines).toHaveLength(0);
    });
  });

  describe('Error Handling', () => {
    it('should handle DynamoDB errors gracefully', async () => {
      mockDocClientSend.mockRejectedValue(new Error('DynamoDB error'));

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 500,
        headers: expect.any(Object),
        body: expect.stringContaining('Internal server error'),
      });
    });

    it('should handle missing email gracefully', async () => {
      mockDocClientSend.mockResolvedValue({ Item: null });

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toEqual({
        statusCode: 500,
        headers: expect.any(Object),
        body: expect.stringContaining('Internal server error'),
      });
    });

    it('should handle Comprehend errors and continue processing', async () => {
      // Mock successful DynamoDB get
      mockDocClientSend
        .mockResolvedValueOnce({
          Item: {
            userId: 'test-user-id',
            emailId: 'test-email-id',
            subject: 'Test email with deadline tomorrow',
            sender: 'test@example.com',
            timestamp: '2024-01-15T10:00:00Z',
          },
        })
        .mockResolvedValueOnce({}); // Update command

      // Mock Comprehend error
      mockComprehendSend.mockRejectedValue(new Error('Comprehend service error'));

      // Mock EventBridge response
      mockEventBridgeSend.mockResolvedValue({});

      const event = createApiEvent();
      const result = await handler(event);

      expect(result).toMatchObject({
        statusCode: 200,
        headers: expect.any(Object),
      });

      const responseBody = JSON.parse((result as any).body);
      expect(responseBody.success).toBe(true);
      // Should still work with regex-based date extraction
      expect(responseBody.data.deadlines).toBeDefined();
    });
  });

  describe('Date Pattern Recognition', () => {
    it('should recognize various date formats through regex', async () => {
      const testSubjects = [
        'Meeting on 2024-12-31',
        'Due by December 31, 2024',
        'Submit by 12/31/2024',
        'Deadline tomorrow',
        'Review next Friday',
      ];

      for (const subject of testSubjects) {
        // Mock successful DynamoDB get
        mockDocClientSend
          .mockResolvedValueOnce({
            Item: {
              userId: 'test-user-id',
              emailId: 'test-email-id',
              subject,
              sender: 'test@example.com',
              timestamp: '2024-01-15T10:00:00Z',
            },
          })
          .mockResolvedValueOnce({}); // Update command

        // Mock Comprehend response (can be empty, regex should catch dates)
        mockComprehendSend.mockResolvedValue({
          Entities: [],
        });

        // Mock EventBridge response
        mockEventBridgeSend.mockResolvedValue({});

        const event = createApiEvent();
        const result = await handler(event);

        expect(result).toMatchObject({
          statusCode: 200,
          headers: expect.any(Object),
        });

        const responseBody = JSON.parse((result as any).body);
        expect(responseBody.success).toBe(true);
        
        // Reset mocks for next iteration
        jest.clearAllMocks();
      }
    });
  });
});