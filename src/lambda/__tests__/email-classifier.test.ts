import { handler } from '../email-classifier';
import { APIGatewayProxyEvent, EventBridgeEvent } from 'aws-lambda';
import { EmailData, EmailClassification, EmailProcessorEvent } from '../../types';

// Mock AWS SDK clients
const mockDynamoSend = jest.fn();
const mockComprehendSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({
      send: mockDynamoSend,
    })),
  },
  GetCommand: jest.fn(),
  UpdateCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-comprehend', () => ({
  ComprehendClient: jest.fn(() => ({
    send: mockComprehendSend,
  })),
  DetectSentimentCommand: jest.fn(),
  DetectEntitiesCommand: jest.fn(),
  DetectKeyPhrasesCommand: jest.fn(),
  DetectSyntaxCommand: jest.fn(),
}));

// Test data
const mockEmailData: EmailData = {
  id: 'test-email-1',
  subject: 'Please respond: Action required for project deadline',
  body: 'Hi there, we need your urgent response on the project deliverables. The deadline is approaching and we require your approval to proceed. Please respond by end of day.',
  sender: 'project.manager@company.com',
  recipients: ['user@company.com'],
  timestamp: new Date('2024-01-15T10:00:00Z'),
  attachments: [],
};

const mockNonActionableEmailData: EmailData = {
  id: 'test-email-2',
  subject: 'Weekly Newsletter - Company Updates',
  body: 'This is our weekly newsletter with company updates and announcements. No action required from your side.',
  sender: 'newsletter@company.com',
  recipients: ['user@company.com'],
  timestamp: new Date('2024-01-15T09:00:00Z'),
  attachments: [],
};

const mockEmailItem = {
  userId: 'test-user-1',
  emailId: 'test-email-1',
  subject: 'Please respond: Action required for project deadline',
  sender: 'project.manager@company.com',
  timestamp: '2024-01-15T10:00:00Z',
  classification: 'pending',
  isActionable: false,
  processedAt: '2024-01-15T10:00:00Z',
};

const mockComprehendSentimentResponse = {
  Sentiment: 'NEUTRAL',
  SentimentScore: {
    Positive: 0.1,
    Negative: 0.1,
    Neutral: 0.8,
    Mixed: 0.0,
  },
};

const mockComprehendEntitiesResponse = {
  Entities: [
    {
      Text: 'end of day',
      Type: 'DATE',
      Score: 0.9,
      BeginOffset: 150,
      EndOffset: 161,
    },
    {
      Text: 'project manager',
      Type: 'PERSON',
      Score: 0.8,
      BeginOffset: 20,
      EndOffset: 35,
    },
  ],
};

const mockComprehendKeyPhrasesResponse = {
  KeyPhrases: [
    {
      Text: 'urgent response',
      Score: 0.95,
      BeginOffset: 25,
      EndOffset: 40,
    },
    {
      Text: 'project deliverables',
      Score: 0.9,
      BeginOffset: 50,
      EndOffset: 70,
    },
    {
      Text: 'approval to proceed',
      Score: 0.85,
      BeginOffset: 120,
      EndOffset: 139,
    },
  ],
};

describe('Email Classifier Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    
    // Set up environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    
    // Default mock responses
    mockDynamoSend.mockResolvedValue({ Item: mockEmailItem });
    mockComprehendSend
      .mockResolvedValueOnce(mockComprehendSentimentResponse)
      .mockResolvedValueOnce(mockComprehendEntitiesResponse)
      .mockResolvedValueOnce(mockComprehendKeyPhrasesResponse);
  });

  describe('EventBridge Event Handling', () => {
    it('should handle classification EventBridge event successfully', async () => {
      const event: EventBridgeEvent<string, EmailProcessorEvent> = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Email Processing Event',
        source: 'outlook-assistant.email-processor',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: {
          emailId: 'test-email-1',
          userId: 'test-user-1',
          action: 'classify',
        },
      };

      await handler(event);

      expect(mockDynamoSend).toHaveBeenCalledTimes(2); // Get email + Update classification
      expect(mockComprehendSend).toHaveBeenCalledTimes(3); // Sentiment + Entities + KeyPhrases
    });

    it('should ignore non-classification EventBridge events', async () => {
      const event: EventBridgeEvent<string, EmailProcessorEvent> = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Email Processing Event',
        source: 'outlook-assistant.email-processor',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: {
          emailId: 'test-email-1',
          userId: 'test-user-1',
          action: 'summarize',
        },
      };

      await handler(event);

      expect(mockDynamoSend).not.toHaveBeenCalled();
      expect(mockComprehendSend).not.toHaveBeenCalled();
    });
  });

  describe('API Gateway Event Handling', () => {
    const createApiEvent = (
      method: string, 
      pathParameters: any = {}, 
      body: string | null = null
    ): APIGatewayProxyEvent => ({
      httpMethod: method,
      path: '/classify',
      pathParameters,
      body,
      headers: {},
      multiValueHeaders: {},
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      requestContext: {
        accountId: '123456789012',
        apiId: 'test-api',
        authorizer: {
          claims: {
            sub: 'test-user-1',
          },
        },
        httpMethod: method,
        identity: {} as any,
        path: '/classify',
        protocol: 'HTTP/1.1',
        requestId: 'test-request-id',
        requestTime: '15/Jan/2024:10:00:00 +0000',
        requestTimeEpoch: 1705312800,
        resourceId: 'test-resource',
        resourcePath: '/classify',
        stage: 'test',
      },
      resource: '/classify',
      stageVariables: null,
      isBase64Encoded: false,
    });

    it('should handle CORS preflight request', async () => {
      const event = createApiEvent('OPTIONS');
      const result = await handler(event) as any;

      expect(result.statusCode).toBe(200);
      expect(result.headers['Access-Control-Allow-Origin']).toBe('*');
    });

    it('should classify email by ID via API Gateway', async () => {
      const event = createApiEvent('POST', { emailId: 'test-email-1' });
      const result = await handler(event) as any;

      expect(result.statusCode).toBe(200);
      
      const response = JSON.parse(result.body);
      expect(response.success).toBe(true);
      expect(response.data).toHaveProperty('isActionable');
      expect(response.data).toHaveProperty('confidence');
      expect(response.data).toHaveProperty('categories');
      expect(response.data).toHaveProperty('suggestedActions');
    });

    it('should classify email content via API Gateway', async () => {
      const event = createApiEvent('POST', {}, JSON.stringify(mockEmailData));
      const result = await handler(event) as any;

      expect(result.statusCode).toBe(200);
      
      const response = JSON.parse(result.body);
      expect(response.success).toBe(true);
      expect(response.data.isActionable).toBe(true);
      expect(response.data.confidence).toBeGreaterThan(0.5);
      expect(response.data.categories).toContain('actionable');
    });

    it('should return 401 for unauthorized requests', async () => {
      const event = createApiEvent('POST', { emailId: 'test-email-1' });
      event.requestContext.authorizer = null;
      
      const result = await handler(event) as any;
      expect(result.statusCode).toBe(401);
    });

    it('should return 404 for non-existent email', async () => {
      mockDynamoSend.mockResolvedValueOnce({ Item: null });
      
      const event = createApiEvent('POST', { emailId: 'non-existent-email' });
      const result = await handler(event) as any;

      expect(result.statusCode).toBe(404);
    });

    it('should return 400 for invalid JSON in request body', async () => {
      const event = createApiEvent('POST', {}, 'invalid json');
      const result = await handler(event) as any;

      expect(result.statusCode).toBe(400);
    });
  });

  describe('Email Classification Logic', () => {
    // We need to test the classification logic by importing the internal functions
    // Since they're not exported, we'll test through the main handler
    
    it('should classify actionable emails correctly', async () => {
      const event = createApiEvent('POST', {}, JSON.stringify(mockEmailData));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.isActionable).toBe(true);
      expect(classification.confidence).toBeGreaterThan(0.5);
      expect(classification.categories).toContain('actionable');
      expect(classification.suggestedActions.length).toBeGreaterThan(0);
    });

    it('should classify non-actionable emails correctly', async () => {
      const event = createApiEvent('POST', {}, JSON.stringify(mockNonActionableEmailData));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.isActionable).toBe(false);
      expect(classification.categories).toContain('informational');
    });

    it('should handle high priority emails', async () => {
      const urgentEmail: EmailData = {
        ...mockEmailData,
        subject: 'URGENT: Critical system failure - immediate action required',
        body: 'This is an emergency situation requiring immediate attention. Please respond ASAP.',
      };

      const event = createApiEvent('POST', {}, JSON.stringify(urgentEmail));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.isActionable).toBe(true);
      expect(classification.categories).toContain('high-priority');
      expect(classification.confidence).toBeGreaterThan(0.8);
    });

    it('should detect meeting-related emails', async () => {
      const meetingEmail: EmailData = {
        ...mockEmailData,
        subject: 'Meeting Request: Project Review Session',
        body: 'Please confirm your availability for the project review meeting scheduled for tomorrow at 2 PM.',
      };

      const event = createApiEvent('POST', {}, JSON.stringify(meetingEmail));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.isActionable).toBe(true);
      expect(classification.categories).toContain('meeting');
      expect(classification.suggestedActions).toContain('Check calendar and respond');
    });

    it('should handle automated emails from no-reply addresses', async () => {
      const automatedEmail: EmailData = {
        ...mockEmailData,
        sender: 'noreply@system.com',
        subject: 'System Notification: Backup completed',
        body: 'Your scheduled backup has completed successfully. No action required.',
      };

      const event = createApiEvent('POST', {}, JSON.stringify(automatedEmail));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.isActionable).toBe(false);
      expect(classification.categories).toContain('automated');
    });

    it('should handle empty email content gracefully', async () => {
      const emptyEmail: EmailData = {
        ...mockEmailData,
        subject: '',
        body: '',
      };

      const event = createApiEvent('POST', {}, JSON.stringify(emptyEmail));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.isActionable).toBe(false);
      expect(classification.confidence).toBe(0);
      expect(classification.categories).toContain('empty');
    });
  });

  describe('Amazon Comprehend Integration', () => {
    it('should handle Comprehend service failures gracefully', async () => {
      // Mock Comprehend to throw an error
      mockComprehendSend.mockRejectedValue(new Error('Comprehend service unavailable'));

      const event = createApiEvent('POST', {}, JSON.stringify(mockEmailData));
      const result = await handler(event) as any;

      // Should still return a classification using fallback keyword analysis
      expect(result.statusCode).toBe(200);
      
      const response = JSON.parse(result.body);
      expect(response.success).toBe(true);
      expect(response.data).toHaveProperty('isActionable');
    });

    it('should enhance classification with sentiment analysis', async () => {
      // Mock negative sentiment
      mockComprehendSend
        .mockResolvedValueOnce({
          Sentiment: 'NEGATIVE',
          SentimentScore: { Negative: 0.8, Positive: 0.1, Neutral: 0.1, Mixed: 0.0 },
        })
        .mockResolvedValueOnce(mockComprehendEntitiesResponse)
        .mockResolvedValueOnce(mockComprehendKeyPhrasesResponse);

      const event = createApiEvent('POST', {}, JSON.stringify(mockEmailData));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.categories).toContain('urgent');
      expect(classification.suggestedActions).toContain('Review immediately - negative sentiment');
    });

    it('should detect time-sensitive content from entities', async () => {
      // Mock entities with date information
      const entitiesWithDates = {
        Entities: [
          {
            Text: 'tomorrow',
            Type: 'DATE',
            Score: 0.9,
            BeginOffset: 50,
            EndOffset: 58,
          },
          {
            Text: '2 PM',
            Type: 'DATE',
            Score: 0.85,
            BeginOffset: 70,
            EndOffset: 74,
          },
        ],
      };

      mockComprehendSend
        .mockResolvedValueOnce(mockComprehendSentimentResponse)
        .mockResolvedValueOnce(entitiesWithDates)
        .mockResolvedValueOnce(mockComprehendKeyPhrasesResponse);

      const event = createApiEvent('POST', {}, JSON.stringify(mockEmailData));
      const result = await handler(event) as any;

      const response = JSON.parse(result.body);
      const classification: EmailClassification = response.data;

      expect(classification.categories).toContain('time-sensitive');
      expect(classification.suggestedActions).toContain('Check for deadlines');
    });
  });

  describe('Error Handling', () => {
    it('should handle DynamoDB errors gracefully', async () => {
      mockDynamoSend.mockRejectedValue(new Error('DynamoDB connection failed'));

      const event = createApiEvent('POST', { emailId: 'test-email-1' });
      const result = await handler(event) as any;

      expect(result.statusCode).toBe(500);
      
      const response = JSON.parse(result.body);
      expect(response.error).toBe('Internal server error');
    });

    it('should handle EventBridge processing errors', async () => {
      mockDynamoSend.mockRejectedValue(new Error('Processing failed'));

      const event: EventBridgeEvent<string, EmailProcessorEvent> = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Email Processing Event',
        source: 'outlook-assistant.email-processor',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: {
          emailId: 'test-email-1',
          userId: 'test-user-1',
          action: 'classify',
        },
      };

      await expect(handler(event)).rejects.toThrow('Processing failed');
    });
  });

  // Helper function to create API Gateway event
  function createApiEvent(
    method: string, 
    pathParameters: any = {}, 
    body: string | null = null
  ): APIGatewayProxyEvent {
    return {
      httpMethod: method,
      path: '/classify',
      pathParameters,
      body,
      headers: {},
      multiValueHeaders: {},
      queryStringParameters: null,
      multiValueQueryStringParameters: null,
      requestContext: {
        accountId: '123456789012',
        apiId: 'test-api',
        authorizer: {
          claims: {
            sub: 'test-user-1',
          },
        },
        httpMethod: method,
        identity: {} as any,
        path: '/classify',
        protocol: 'HTTP/1.1',
        requestId: 'test-request-id',
        requestTime: '15/Jan/2024:10:00:00 +0000',
        requestTimeEpoch: 1705312800,
        resourceId: 'test-resource',
        resourcePath: '/classify',
        stage: 'test',
      },
      resource: '/classify',
      stageVariables: null,
      isBase64Encoded: false,
    };
  }
});