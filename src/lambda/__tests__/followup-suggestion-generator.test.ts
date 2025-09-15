import { handler } from '../followup-suggestion-generator';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { APIGatewayProxyEvent } from 'aws-lambda';

// Mock AWS SDK clients
const mockSend = jest.fn();
const mockBedrockSend = jest.fn();

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({
      send: mockSend,
    })),
  },
  GetCommand: jest.fn(),
  PutCommand: jest.fn(),
  QueryCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-bedrock-runtime', () => ({
  BedrockRuntimeClient: jest.fn(() => ({
    send: mockBedrockSend,
  })),
  InvokeModelCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(),
}));

describe('Follow-up Suggestion Generator Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockClear();
    mockBedrockSend.mockClear();
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.FOLLOWUP_SUGGESTIONS_TABLE_NAME = 'test-followup-suggestions-table';
    process.env.BEDROCK_MODEL_ID = 'anthropic.claude-3-sonnet-20240229-v1:0';
  });

  describe('Step Functions Invocation', () => {
    it('should generate follow-up suggestion from Step Functions', async () => {
      const stepFunctionEvent = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        conversationId: 'conv-123',
        type: 'gentle_followup_suggestion',
        waitTime: '72_hours',
      };

      const mockEmail = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        subject: 'Test Email Subject',
        sender: 'sender@example.com',
        body: 'This is a test email body content.',
        timestamp: '2024-01-01T00:00:00Z',
      };

      const mockBedrockResponse = {
        body: new TextEncoder().encode(JSON.stringify({
          content: [{
            text: JSON.stringify({
              suggestion: 'Hi, I wanted to follow up on my previous email. Could you please provide an update when convenient?',
              context: 'No response received after 72 hours. A gentle follow-up is recommended.',
              confidence: 85,
            }),
          }],
        })),
      };

      // Mock getting original email
      mockSend.mockResolvedValueOnce({
        Item: mockEmail,
      });

      // Mock getting conversation emails
      mockSend.mockResolvedValueOnce({
        Items: [mockEmail],
      });

      // Mock Bedrock response
      mockBedrockSend.mockResolvedValueOnce(mockBedrockResponse);

      // Mock storing suggestion
      mockSend.mockResolvedValueOnce({});

      const result = await handler(stepFunctionEvent);

      expect(result).toEqual(
        expect.objectContaining({
          emailId: 'test-email-123',
          userId: 'test-user-123',
          conversationId: 'conv-123',
          suggestionType: 'gentle_followup_suggestion',
          suggestion: expect.stringContaining('follow up'),
          confidence: 85,
        })
      );

      expect(mockSend).toHaveBeenCalledTimes(3); // Get email, get conversation, store suggestion
      expect(mockBedrockSend).toHaveBeenCalledTimes(1);
    });

    it('should use fallback suggestion when Bedrock fails', async () => {
      const stepFunctionEvent = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        conversationId: 'conv-123',
        type: 'gentle_followup_suggestion',
        waitTime: '72_hours',
      };

      const mockEmail = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        subject: 'Test Email Subject',
        sender: 'sender@example.com',
        body: 'This is a test email body content.',
        timestamp: '2024-01-01T00:00:00Z',
      };

      // Mock getting original email
      mockSend.mockResolvedValueOnce({
        Item: mockEmail,
      });

      // Mock getting conversation emails
      mockSend.mockResolvedValueOnce({
        Items: [mockEmail],
      });

      // Mock Bedrock failure
      mockBedrockSend.mockRejectedValueOnce(new Error('Bedrock error'));

      // Mock storing suggestion
      mockSend.mockResolvedValueOnce({});

      const result = await handler(stepFunctionEvent);

      expect(result).toEqual(
        expect.objectContaining({
          emailId: 'test-email-123',
          userId: 'test-user-123',
          suggestionType: 'gentle_followup_suggestion',
          suggestion: expect.stringContaining('Test Email Subject'),
          confidence: 60, // Fallback confidence
        })
      );
    });
  });

  describe('API Gateway Events', () => {
    const mockApiEvent: APIGatewayProxyEvent = {
      httpMethod: 'GET',
      path: '/followup-suggestion/test-email-123',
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

    it('should get existing follow-up suggestion', async () => {
      const mockSuggestion = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        conversationId: 'conv-123',
        suggestionType: 'gentle_followup',
        suggestion: 'Test follow-up suggestion',
        confidence: 85,
        createdAt: '2024-01-01T00:00:00Z',
      };

      mockSend.mockResolvedValueOnce({
        Item: mockSuggestion,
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
          data: mockSuggestion,
        }),
      });
    });

    it('should return 404 when suggestion not found', async () => {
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
          error: 'Follow-up suggestion not found',
        }),
      });
    });

    it('should generate new follow-up suggestion via POST', async () => {
      const postEvent = {
        ...mockApiEvent,
        httpMethod: 'POST',
        body: JSON.stringify({
          conversationId: 'conv-123',
          type: 'gentle_followup_suggestion',
          waitTime: '72_hours',
        }),
      };

      const mockEmail = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        subject: 'Test Email Subject',
        sender: 'sender@example.com',
        body: 'This is a test email body content.',
        timestamp: '2024-01-01T00:00:00Z',
      };

      // Mock getting original email
      mockSend.mockResolvedValueOnce({
        Item: mockEmail,
      });

      // Mock getting conversation emails
      mockSend.mockResolvedValueOnce({
        Items: [mockEmail],
      });

      // Mock Bedrock failure (use fallback)
      mockBedrockSend.mockRejectedValueOnce(new Error('Bedrock error'));

      // Mock storing suggestion
      mockSend.mockResolvedValueOnce({});

      const result = await handler(postEvent);

      expect(result).toEqual({
        statusCode: 200,
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
        body: expect.stringContaining('Follow-up suggestion generated successfully'),
      });
    });
  });

  describe('Error Handling', () => {
    it('should handle missing email gracefully', async () => {
      const stepFunctionEvent = {
        emailId: 'nonexistent-email',
        userId: 'test-user-123',
        conversationId: 'conv-123',
        type: 'gentle_followup_suggestion',
      };

      // Mock email not found
      mockSend.mockResolvedValueOnce({
        Item: null,
      });

      await expect(handler(stepFunctionEvent)).rejects.toThrow('Email not found: nonexistent-email');
    });

    it('should handle unauthorized API requests', async () => {
      const unauthorizedEvent = {
        httpMethod: 'GET',
        path: '/followup-suggestion/test-email-123',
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

    it('should handle invalid POST request body', async () => {
      const invalidPostEvent = {
        httpMethod: 'POST',
        path: '/followup-suggestion/test-email-123',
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
        body: JSON.stringify({
          // Missing required fields
        }),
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
  });

  describe('Bedrock Integration', () => {
    it('should parse JSON response from Bedrock correctly', async () => {
      const stepFunctionEvent = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        conversationId: 'conv-123',
        type: 'urgent_followup',
        waitTime: '48_hours',
      };

      const mockEmail = {
        emailId: 'test-email-123',
        userId: 'test-user-123',
        subject: 'Urgent: Project Deadline',
        sender: 'sender@example.com',
        body: 'This is an urgent email about project deadline.',
        timestamp: '2024-01-01T00:00:00Z',
      };

      const mockBedrockResponse = {
        body: new TextEncoder().encode(JSON.stringify({
          content: [{
            text: JSON.stringify({
              suggestion: 'Hi, this is urgent. Please respond ASAP regarding the project deadline.',
              context: 'This is an urgent matter that requires immediate attention.',
              confidence: 95,
            }),
          }],
        })),
      };

      // Mock getting original email
      mockSend.mockResolvedValueOnce({
        Item: mockEmail,
      });

      // Mock getting conversation emails
      mockSend.mockResolvedValueOnce({
        Items: [mockEmail],
      });

      // Mock Bedrock response
      mockBedrockSend.mockResolvedValueOnce(mockBedrockResponse);

      // Mock storing suggestion
      mockSend.mockResolvedValueOnce({});

      const result = await handler(stepFunctionEvent);

      expect(result).toEqual(
        expect.objectContaining({
          suggestionType: 'urgent_followup',
          suggestion: 'Hi, this is urgent. Please respond ASAP regarding the project deadline.',
          confidence: 95,
        })
      );
    });
  });
});