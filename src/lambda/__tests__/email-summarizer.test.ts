import { EmailData, EmailSummary, EmailProcessorEvent } from '../../types';
import { APIGatewayProxyEvent, EventBridgeEvent } from 'aws-lambda';

// Mock the entire AWS SDK modules
jest.mock('@aws-sdk/client-bedrock-runtime');
jest.mock('@aws-sdk/lib-dynamodb');

// Import after mocking
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

// Mock implementations
const mockBedrockSend = jest.fn();
const mockDynamoSend = jest.fn();

(BedrockRuntimeClient as jest.Mock).mockImplementation(() => ({
  send: mockBedrockSend
}));

(DynamoDBDocumentClient.from as jest.Mock).mockReturnValue({
  send: mockDynamoSend
});

// Import the functions after mocking
import { 
  generateEmailSummary, 
  apiHandler, 
  eventHandler 
} from '../email-summarizer';

// Test data
const mockEmailData: EmailData = {
  id: 'test-email-1',
  subject: 'Project Update and Action Items',
  body: `Dear Team,

I hope this email finds you well. I wanted to provide you with an update on our current project status and outline some important action items that need immediate attention.

Project Status:
We have successfully completed Phase 1 of the project, which included the initial research and planning stages. The team has done an excellent job meeting all the milestones on time. However, we are now facing some challenges in Phase 2 that require immediate action.

Key Issues:
1. The API integration is taking longer than expected due to authentication complexities
2. We need additional resources for the frontend development
3. The database schema needs to be revised based on new requirements

Action Items:
1. John - Please complete the API authentication by Friday, December 15th
2. Sarah - Coordinate with the design team to finalize the UI mockups by Wednesday
3. Mike - Review and update the database schema by Thursday
4. All team members - Attend the emergency meeting on Monday at 2 PM

Next Steps:
We will be holding an emergency team meeting on Monday, December 11th at 2:00 PM in Conference Room B to discuss these issues and develop a recovery plan. Please come prepared with your current status updates and any blockers you're facing.

The client has been informed about the potential delay, and they are understanding but expect a revised timeline by end of week. This is critical for maintaining our relationship with them.

Please let me know if you have any questions or concerns. We need everyone's full commitment to get back on track.

Best regards,
Project Manager`,
  sender: 'manager@company.com',
  recipients: ['team@company.com'],
  timestamp: new Date('2023-12-10T10:00:00Z'),
  attachments: []
};

const mockBedrockResponse = {
  content: [{
    type: 'text',
    text: JSON.stringify({
      summary: 'Project update email outlining completion of Phase 1 and challenges in Phase 2. Key issues include API integration delays, resource needs, and database schema revisions. Emergency team meeting scheduled for Monday 2 PM to address issues and create recovery plan.',
      keyPoints: [
        'Phase 1 completed successfully on time',
        'Phase 2 facing challenges with API integration and resources',
        'Database schema needs revision based on new requirements',
        'Client informed of potential delay, expects revised timeline by end of week'
      ],
      actionItems: [
        'John - Complete API authentication by Friday, December 15th',
        'Sarah - Coordinate with design team for UI mockups by Wednesday',
        'Mike - Review and update database schema by Thursday',
        'All team members - Attend emergency meeting Monday at 2 PM'
      ]
    })
  }],
  usage: {
    input_tokens: 500,
    output_tokens: 200
  }
};

const mockEmailItem = {
  userId: 'user-123',
  emailId: 'test-email-1',
  subject: 'Project Update and Action Items',
  sender: 'manager@company.com',
  timestamp: '2023-12-10T10:00:00Z',
  classification: 'actionable',
  isActionable: true,
  summary: mockEmailData.body,
  deadlines: [],
  followUpRequired: true,
  processedAt: '2023-12-10T10:05:00Z'
};

describe('Email Summarizer Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    
    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.BEDROCK_MODEL_ID = 'anthropic.claude-3-sonnet-20240229-v1:0';
  });

  describe('generateEmailSummary', () => {
    it('should generate summary with default configuration', async () => {
      // Mock Bedrock response
      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(mockBedrockResponse))
      });

      const result = await generateEmailSummary(mockEmailData);

      expect(result).toEqual({
        summary: expect.stringContaining('Project update email'),
        keyPoints: expect.arrayContaining([
          expect.stringContaining('Phase 1 completed')
        ]),
        actionItems: expect.arrayContaining([
          expect.stringContaining('John - Complete API authentication')
        ]),
        wordCount: expect.any(Number)
      });

      // Verify Bedrock was called
      expect(mockBedrockSend).toHaveBeenCalledTimes(1);
    });

    it('should handle different summary configurations', async () => {
      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(mockBedrockResponse))
      });

      const config = {
        maxLength: 'short' as const,
        style: 'executive' as const,
        includeActionItems: true,
        includeKeyPoints: false
      };

      const result = await generateEmailSummary(mockEmailData, config);

      expect(result).toBeDefined();
      expect(result.summary).toBeTruthy();
      
      // Verify Bedrock was called
      expect(mockBedrockSend).toHaveBeenCalledTimes(1);
    });

    it('should handle malformed Bedrock response gracefully', async () => {
      const malformedResponse = {
        content: [{
          type: 'text',
          text: 'This is not valid JSON response'
        }],
        usage: { input_tokens: 100, output_tokens: 50 }
      };

      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(malformedResponse))
      });

      const result = await generateEmailSummary(mockEmailData);

      expect(result).toEqual({
        summary: 'This is not valid JSON response',
        keyPoints: [],
        actionItems: [],
        wordCount: expect.any(Number)
      });
    });

    it('should handle Bedrock API errors', async () => {
      mockBedrockSend.mockRejectedValue(new Error('Bedrock API error'));

      await expect(generateEmailSummary(mockEmailData))
        .rejects.toThrow('Failed to generate summary: Bedrock API error');
    });

    it('should handle empty Bedrock response', async () => {
      mockBedrockSend.mockResolvedValue({
        body: undefined
      });

      await expect(generateEmailSummary(mockEmailData))
        .rejects.toThrow('Failed to generate summary: No response body from Bedrock');
    });
  });

  describe('apiHandler', () => {
    const mockApiEvent: APIGatewayProxyEvent = {
      httpMethod: 'POST',
      path: '/summarize',
      headers: {},
      multiValueHeaders: {},
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      pathParameters: null,
      stageVariables: null,
      requestContext: {} as any,
      resource: '',
      isBase64Encoded: false,
      body: JSON.stringify({
        emailId: 'test-email-1',
        userId: 'user-123',
        config: {
          maxLength: 'medium',
          style: 'bullet'
        }
      })
    };

    it('should handle successful summarization request', async () => {
      // Mock DynamoDB get
      mockDynamoSend.mockResolvedValueOnce({
        Item: mockEmailItem
      });

      // Mock Bedrock response
      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(mockBedrockResponse))
      });

      // Mock DynamoDB update
      mockDynamoSend.mockResolvedValueOnce({});

      const result = await apiHandler(mockApiEvent);

      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body.success).toBe(true);
      expect(body.data).toBeDefined();
      expect(body.data.summary).toBeTruthy();
    });

    it('should handle OPTIONS request for CORS', async () => {
      const optionsEvent = { ...mockApiEvent, httpMethod: 'OPTIONS' };
      
      const result = await apiHandler(optionsEvent);

      expect(result.statusCode).toBe(200);
      expect(result.headers?.['Access-Control-Allow-Origin']).toBe('*');
      expect(result.body).toBe('');
    });

    it('should return 405 for unsupported HTTP methods', async () => {
      const getEvent = { ...mockApiEvent, httpMethod: 'GET' };
      
      const result = await apiHandler(getEvent);

      expect(result.statusCode).toBe(405);
      const body = JSON.parse(result.body);
      expect(body.error).toBe('Method not allowed');
    });

    it('should return 400 for missing parameters', async () => {
      const invalidEvent = {
        ...mockApiEvent,
        body: JSON.stringify({ emailId: 'test-email-1' }) // Missing userId
      };
      
      const result = await apiHandler(invalidEvent);

      expect(result.statusCode).toBe(400);
      const body = JSON.parse(result.body);
      expect(body.error).toContain('Missing required parameters');
    });

    it('should return 404 for non-existent email', async () => {
      mockDynamoSend.mockResolvedValue({ Item: undefined });
      
      const result = await apiHandler(mockApiEvent);

      expect(result.statusCode).toBe(404);
      const body = JSON.parse(result.body);
      expect(body.error).toBe('Email not found');
    });

    it('should handle internal server errors', async () => {
      mockDynamoSend.mockRejectedValue(new Error('DynamoDB error'));
      
      const result = await apiHandler(mockApiEvent);

      expect(result.statusCode).toBe(500);
      const body = JSON.parse(result.body);
      expect(body.success).toBe(false);
      expect(body.error).toContain('DynamoDB error');
    });
  });

  describe('eventHandler', () => {
    const mockEventBridgeEvent: EventBridgeEvent<string, EmailProcessorEvent> = {
      version: '0',
      id: 'test-event-id',
      'detail-type': 'Email Processing Event',
      source: 'outlook-assistant',
      account: '123456789012',
      time: '2023-12-10T10:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: {
        emailId: 'test-email-1',
        userId: 'user-123',
        action: 'summarize'
      }
    };

    it('should process summarization event successfully', async () => {
      // Mock DynamoDB get with email that meets word threshold
      const longEmailItem = {
        ...mockEmailItem,
        summary: 'This is a very long email content that exceeds 500 words. '.repeat(50) // Creates 500+ words
      };
      
      mockDynamoSend.mockResolvedValueOnce({
        Item: longEmailItem
      });

      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(mockBedrockResponse))
      });

      mockDynamoSend.mockResolvedValueOnce({});

      await expect(eventHandler(mockEventBridgeEvent)).resolves.toBeUndefined();

      expect(mockBedrockSend).toHaveBeenCalledTimes(1);
      expect(mockDynamoSend).toHaveBeenCalledTimes(2); // Get + Update
    });

    it('should ignore non-summarize actions', async () => {
      const classifyEvent = {
        ...mockEventBridgeEvent,
        detail: { ...mockEventBridgeEvent.detail, action: 'classify' as any }
      };

      await expect(eventHandler(classifyEvent)).resolves.toBeUndefined();

      expect(mockBedrockSend).not.toHaveBeenCalled();
      expect(mockDynamoSend).not.toHaveBeenCalled();
    });

    it('should skip emails below word threshold', async () => {
      const shortEmailItem = {
        ...mockEmailItem,
        summary: 'Short email content' // Less than 500 words
      };
      
      mockDynamoSend.mockResolvedValue({
        Item: shortEmailItem
      });

      await expect(eventHandler(mockEventBridgeEvent)).resolves.toBeUndefined();

      expect(mockBedrockSend).not.toHaveBeenCalled();
      expect(mockDynamoSend).toHaveBeenCalledTimes(1); // Only Get, no Update
    });

    it('should handle missing email gracefully', async () => {
      mockDynamoSend.mockResolvedValue({ Item: undefined });

      await expect(eventHandler(mockEventBridgeEvent)).resolves.toBeUndefined();

      expect(mockBedrockSend).not.toHaveBeenCalled();
    });

    it('should propagate errors for debugging', async () => {
      mockDynamoSend.mockRejectedValue(new Error('DynamoDB connection error'));

      await expect(eventHandler(mockEventBridgeEvent))
        .rejects.toThrow('DynamoDB connection error');
    });
  });

  describe('Edge Cases and Error Handling', () => {
    it('should handle very long email content', async () => {
      const veryLongEmail = {
        ...mockEmailData,
        body: 'Very long content. '.repeat(10000) // Very long email
      };

      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(mockBedrockResponse))
      });

      const result = await generateEmailSummary(veryLongEmail);

      expect(result).toBeDefined();
      expect(result.wordCount).toBeGreaterThan(10000);
    });

    it('should handle emails with special characters', async () => {
      const specialCharEmail = {
        ...mockEmailData,
        body: 'Email with special chars: áéíóú, 中文, 🚀, "quotes", & symbols'
      };

      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify(mockBedrockResponse))
      });

      const result = await generateEmailSummary(specialCharEmail);

      expect(result).toBeDefined();
      expect(result.summary).toBeTruthy();
    });

    it('should handle empty email body', async () => {
      const emptyEmail = {
        ...mockEmailData,
        body: ''
      };

      mockBedrockSend.mockResolvedValue({
        body: Buffer.from(JSON.stringify({
          ...mockBedrockResponse,
          content: [{
            type: 'text',
            text: JSON.stringify({
              summary: 'Empty email content',
              keyPoints: [],
              actionItems: []
            })
          }]
        }))
      });

      const result = await generateEmailSummary(emptyEmail);

      expect(result).toBeDefined();
      expect(result.wordCount).toBe(0);
    });
  });
});