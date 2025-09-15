import { handler } from '../external-response-monitor';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SFNClient } from '@aws-sdk/client-sfn';
import { APIGatewayProxyEvent, EventBridgeEvent } from 'aws-lambda';

// Mock AWS SDK clients
const mockSend = jest.fn();

jest.mock('@aws-sdk/lib-dynamodb', () => {
  const mockSend = jest.fn();
  return {
    DynamoDBDocumentClient: {
      from: jest.fn(() => ({
        send: mockSend,
      })),
    },
    GetCommand: jest.fn(),
    PutCommand: jest.fn(),
    UpdateCommand: jest.fn(),
    QueryCommand: jest.fn(),
    ScanCommand: jest.fn(),
  };
});

jest.mock('@aws-sdk/client-sfn', () => {
  const mockSend = jest.fn();
  return {
    SFNClient: jest.fn(() => ({
      send: mockSend,
    })),
    StartExecutionCommand: jest.fn(),
  };
});

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(),
}));

describe('External Response Monitor Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockClear();
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.EXTERNAL_RESPONSE_TABLE_NAME = 'test-external-response-table';
    process.env.EXTERNAL_RESPONSE_WORKFLOW_ARN = 'arn:aws:states:us-east-1:123456789012:stateMachine:test-workflow';
  });

  describe('API Gateway Events', () => {
    const mockApiEvent: APIGatewayProxyEvent = {
      httpMethod: 'GET',
      path: '/external-response/test-email-123',
      pathParameters: { emailId: 'test-email-123' },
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

    it('should get external response status', async () => {
      const mockTrackingItem = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        conversationId: 'conv-123',
        status: 'waiting',
        responseReceived: false,
        createdAt: '2024-01-01T00:00:00Z',
      };

      mockSend.mockResolvedValueOnce({
        Item: mockTrackingItem,
      });

      const result = await handler(mockApiEvent);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        }),
        body: JSON.stringify({
          success: true,
          data: mockTrackingItem,
        }),
      });
    });

    it('should return 404 when external response tracking not found', async () => {
      mockSend.mockResolvedValueOnce({
        Item: null,
      });

      const result = await handler(mockApiEvent);

      expect(result).toEqual({
        statusCode: 404,
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          error: 'External response tracking not found',
        }),
      });
    });

    it('should start external response monitoring', async () => {
      const postEvent = {
        ...mockApiEvent,
        httpMethod: 'POST',
        body: JSON.stringify({
          conversationId: 'conv-123',
          originalTimestamp: '2024-01-01T00:00:00Z',
        }),
      };

      mockSend.mockResolvedValueOnce({}); // PutCommand
      mockSend.mockResolvedValueOnce({}); // StartExecutionCommand

      const result = await handler(postEvent);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: expect.stringContaining('External response monitoring started successfully'),
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'test-external-response-table',
          Item: expect.objectContaining({
            emailId: 'test-email-123',
            userId: 'test-user-123',
            conversationId: 'conv-123',
            status: 'waiting',
          }),
        })
      );
    });

    it('should mark external response as resolved', async () => {
      const putEvent = {
        ...mockApiEvent,
        httpMethod: 'PUT',
      };

      mockSend.mockResolvedValueOnce({}); // UpdateCommand

      const result = await handler(putEvent);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: expect.stringContaining('External response marked as resolved'),
      });

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'test-external-response-table',
          Key: { emailId: 'test-email-123', userId: 'test-user-123' },
          UpdateExpression: expect.stringContaining('userMarkedResolved'),
        })
      );
    });
  });

  describe('EventBridge Events', () => {
    const mockEventBridgeEvent: EventBridgeEvent<string, any> = {
      version: '0',
      id: 'test-event-id',
      'detail-type': 'External Response Monitor',
      source: 'outlook-assistant.external-response-monitor',
      account: '123456789012',
      time: '2024-01-01T00:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: {
        action: 'check_external_response',
        userId: 'test-user-123',
        emailId: 'test-email-123',
        conversationId: 'conv-123',
        originalTimestamp: '2024-01-01T00:00:00Z',
      },
    };

    it('should check external response', async () => {
      // Mock getting tracking item
      mockSend.mockResolvedValueOnce({
        Item: {
          emailId: 'test-email-123',
          userId: 'test-user-123',
          userMarkedResolved: false,
        },
      });

      // Mock querying emails
      mockSend.mockResolvedValueOnce({
        Items: [],
      });

      // Mock updating status
      mockSend.mockResolvedValueOnce({});

      await handler(mockEventBridgeEvent);

      expect(mockSend).toHaveBeenCalledTimes(3);
    });

    it('should start monitoring', async () => {
      const startEvent = {
        ...mockEventBridgeEvent,
        detail: {
          ...mockEventBridgeEvent.detail,
          action: 'start_monitoring',
        },
      };

      mockSend.mockResolvedValueOnce({}); // PutCommand
      mockSend.mockResolvedValueOnce({}); // StartExecutionCommand

      await handler(startEvent);

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'test-external-response-table',
        })
      );
    });
  });

  describe('Error Handling', () => {
    it('should handle DynamoDB errors gracefully', async () => {
      const mockApiEvent: APIGatewayProxyEvent = {
        httpMethod: 'GET',
        path: '/external-response/test-email-123',
        pathParameters: { emailId: 'test-email-123' },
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

      mockSend.mockRejectedValueOnce(new Error('DynamoDB error'));

      const result = await handler(mockApiEvent);

      expect(result).toEqual({
        statusCode: 500,
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: expect.stringContaining('Internal server error'),
      });
    });

    it('should handle unauthorized requests', async () => {
      const unauthorizedEvent = {
        httpMethod: 'GET',
        path: '/external-response/test-email-123',
        pathParameters: { emailId: 'test-email-123' },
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
  });
});