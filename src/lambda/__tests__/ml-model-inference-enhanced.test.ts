import { handler } from '../ml-model-inference';
import { APIGatewayProxyEvent } from 'aws-lambda';

// Mock environment variables
process.env.AWS_REGION = 'us-east-1';
process.env.AB_TEST_TABLE_NAME = 'test-ab-tests';
process.env.FEEDBACK_TABLE_NAME = 'test-feedback';
process.env.METRICS_TABLE_NAME = 'test-metrics';
process.env.ML_ENDPOINT_NAME = 'test-ml-endpoint';

// Mock the A/B testing service
jest.mock('../services/ab-testing-service', () => ({
  ABTestingService: jest.fn().mockImplementation(() => ({
    createABTest: jest.fn().mockResolvedValue(undefined),
    getActiveABTest: jest.fn().mockResolvedValue({
      testId: 'test-123',
      testType: 'classification',
      modelAEndpoint: 'model-a-endpoint',
      modelBEndpoint: 'model-b-endpoint',
      trafficSplit: 50,
      isActive: true,
    }),
    recordPrediction: jest.fn().mockResolvedValue(undefined),
    recordFeedback: jest.fn().mockResolvedValue(undefined),
    analyzeABTestResults: jest.fn().mockResolvedValue({
      testId: 'test-123',
      winner: 'model-b',
      confidence: 0.15,
      statisticalSignificance: true,
      modelAMetrics: {
        accuracy: 0.85,
        totalPredictions: 100,
      },
      modelBMetrics: {
        accuracy: 0.90,
        totalPredictions: 100,
      },
      recommendation: 'Deploy model-b to production',
    }),
    deactivateABTest: jest.fn().mockResolvedValue(undefined),
  })),
}));

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-sagemaker-runtime', () => ({
  SageMakerRuntimeClient: jest.fn(),
  InvokeEndpointCommand: jest.fn(),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({
      send: jest.fn().mockResolvedValue({
        Item: {
          testType: 'classification',
          testId: 'test-123',
          isActive: true,
        },
      }),
    }),
  },
  GetCommand: jest.fn(),
  PutCommand: jest.fn(),
}));

describe('ML Model Inference Enhanced', () => {
  const mockAPIGatewayEvent: Partial<APIGatewayProxyEvent> = {
    httpMethod: 'POST',
    path: '/api/v1/ml/inference/classify',
    headers: {},
    body: JSON.stringify({
      id: 'email-123',
      subject: 'Important meeting tomorrow',
      body: 'Please confirm your attendance for the meeting scheduled tomorrow at 2 PM.',
      sender: 'manager@company.com',
      recipients: ['user@company.com'],
      timestamp: new Date().toISOString(),
    }),
    requestContext: {
      authorizer: {
        claims: {
          sub: 'test-user-123',
        },
      },
    } as any,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Enhanced ML Classification', () => {
    it('should classify email with A/B testing integration', async () => {
      // Mock SageMaker response
      const mockSageMakerResponse = {
        Body: new TextEncoder().encode(JSON.stringify({
          label: 'LABEL_1',
          score: 0.85,
        })),
      };

      const { SageMakerRuntimeClient } = require('@aws-sdk/client-sagemaker-runtime');
      const mockClient = {
        send: jest.fn().mockResolvedValue(mockSageMakerResponse),
      };
      SageMakerRuntimeClient.mockImplementation(() => mockClient);

      const result = await handler(mockAPIGatewayEvent as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.isActionable).toBe(true);
      expect(responseBody.data.confidence).toBeGreaterThan(0);
      expect(responseBody.data.modelVersion).toBeDefined();
    });

    it('should handle feedback submission with A/B test recording', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/inference/feedback',
        body: JSON.stringify({
          emailId: 'email-123',
          feedback: 'correct',
          originalPrediction: {
            isActionable: true,
            confidence: 0.85,
          },
          modelVersion: 'model-a',
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.feedbackId).toBe('test-user-123:email-123');
    });

    it('should create A/B test successfully', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/ab-test',
        body: JSON.stringify({
          testId: 'new-test-123',
          testType: 'classification',
          modelAEndpoint: 'model-a-endpoint',
          modelBEndpoint: 'model-b-endpoint',
          trafficSplit: 70,
          isActive: true,
          startDate: '2024-01-01T00:00:00Z',
          successMetrics: ['accuracy', 'user_feedback'],
          minimumSampleSize: 100,
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.testId).toBe('new-test-123');
    });

    it('should get A/B test status', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'GET',
        path: '/api/v1/ml/ab-test-status',
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.testId).toBe('test-123');
      expect(responseBody.data.isActive).toBe(true);
    });

    it('should get A/B test results', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'GET',
        path: '/api/v1/ml/ab-test-results',
        queryStringParameters: {
          testId: 'test-123',
        },
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.winner).toBe('model-b');
      expect(responseBody.data.statisticalSignificance).toBe(true);
      expect(responseBody.data.recommendation).toContain('model-b');
    });

    it('should deactivate A/B test', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/ab-test/deactivate',
        body: JSON.stringify({
          testType: 'classification',
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.testType).toBe('classification');
    });
  });

  describe('Fallback Mechanisms', () => {
    it('should fallback to rule-based classification when ML fails', async () => {
      // Mock SageMaker to throw error
      const { SageMakerRuntimeClient } = require('@aws-sdk/client-sagemaker-runtime');
      const mockClient = {
        send: jest.fn().mockRejectedValue(new Error('Endpoint not found')),
      };
      SageMakerRuntimeClient.mockImplementation(() => mockClient);

      const result = await handler(mockAPIGatewayEvent as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.modelVersion).toBe('rule-based-fallback');
      expect(responseBody.data.confidence).toBeLessThan(0.8); // Lower confidence for fallback
    });

    it('should handle missing A/B test configuration gracefully', async () => {
      // Mock no active A/B test
      const { ABTestingService } = require('../services/ab-testing-service');
      const mockService = new ABTestingService();
      mockService.getActiveABTest.mockResolvedValue(null);

      const result = await handler(mockAPIGatewayEvent as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      // Should still work without A/B testing
    });
  });

  describe('Error Handling', () => {
    it('should handle missing testId parameter for A/B test results', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'GET',
        path: '/api/v1/ml/ab-test-results',
        queryStringParameters: null, // Missing testId
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(400);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toContain('Missing testId parameter');
    });

    it('should handle invalid A/B test configuration', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/ab-test',
        body: JSON.stringify({
          // Missing required fields
          testId: 'test-123',
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(400);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toContain('modelAEndpoint');
    });

    it('should handle invalid traffic split', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/ab-test',
        body: JSON.stringify({
          testId: 'test-123',
          testType: 'classification',
          modelAEndpoint: 'model-a',
          modelBEndpoint: 'model-b',
          trafficSplit: 150, // Invalid
          isActive: true,
          startDate: '2024-01-01T00:00:00Z',
          successMetrics: ['accuracy'],
          minimumSampleSize: 100,
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(400);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toContain('trafficSplit must be between 0 and 100');
    });

    it('should handle missing request body for feedback', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/inference/feedback',
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(400);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toBe('Request body is required');
    });

    it('should handle unauthorized requests', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        requestContext: {
          authorizer: {
            claims: {
              // Missing sub claim
            },
          },
        } as any,
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(401);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toContain('Unauthorized');
    });

    it('should handle CORS preflight requests', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'OPTIONS',
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent);

      expect(result.statusCode).toBe(200);
      expect(result.headers['Access-Control-Allow-Origin']).toBe('*');
      expect(result.headers['Access-Control-Allow-Methods']).toContain('POST');
    });
  });
});