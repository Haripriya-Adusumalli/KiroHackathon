import { handler } from '../ml-model-trainer';
import { APIGatewayProxyEvent, APIGatewayProxyResult, ScheduledEvent } from 'aws-lambda';

// Mock environment variables
process.env.AWS_REGION = 'us-east-1';
process.env.TRAINING_DATA_BUCKET = 'test-bucket';
process.env.EMAILS_TABLE_NAME = 'test-emails';
process.env.FEEDBACK_TABLE_NAME = 'test-feedback';
process.env.SAGEMAKER_ROLE_ARN = 'arn:aws:iam::123456789012:role/SageMakerRole';

// Mock the services
jest.mock('../../services/model-retraining-pipeline', () => ({
  ModelRetrainingPipeline: jest.fn().mockImplementation(() => ({
    triggerRetraining: jest.fn().mockResolvedValue({
      jobId: 'test-job-123',
      jobName: 'test-training-job',
      status: 'completed',
      startTime: '2024-01-01T00:00:00Z',
      endTime: '2024-01-01T01:00:00Z',
      metrics: {
        accuracy: 0.92,
        precision: 0.90,
        recall: 0.88,
        f1Score: 0.89,
        improvement: 0.05,
      },
    }),
    assessDataQuality: jest.fn().mockResolvedValue({
      totalSamples: 1000,
      feedbackSamples: 200,
      actionableSamples: 500,
      nonActionableSamples: 500,
      classBalance: 0.5,
      dataQualityScore: 0.85,
      recommendations: ['Data quality is good'],
    }),
  })),
}));

jest.mock('../../services/model-deployment-service', () => ({
  ModelDeploymentService: jest.fn().mockImplementation(() => ({
    deployModel: jest.fn().mockResolvedValue({
      endpointName: 'test-endpoint',
      endpointStatus: 'InService',
      productionVariants: [{
        variantName: 'primary',
        modelName: 'test-model',
        instanceType: 'ml.t2.medium',
        currentWeight: 100,
      }],
    }),
    listEndpoints: jest.fn().mockResolvedValue([
      {
        endpointName: 'endpoint-1',
        endpointStatus: 'InService',
        productionVariants: [],
      },
    ]),
  })),
}));

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-sagemaker', () => ({
  SageMakerClient: jest.fn(),
  CreateTrainingJobCommand: jest.fn(),
  DescribeTrainingJobCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(),
  PutObjectCommand: jest.fn(),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({
      send: jest.fn(),
    }),
  },
  ScanCommand: jest.fn(),
}));

describe('ML Model Trainer Enhanced', () => {
  const mockAPIGatewayEvent: Partial<APIGatewayProxyEvent> = {
    httpMethod: 'POST',
    path: '/api/v1/ml/training/retrain',
    headers: {},
    body: JSON.stringify({
      minimumFeedbackSamples: 100,
      minimumAccuracyImprovement: 0.02,
      trainingInstanceType: 'ml.g4dn.xlarge',
      maxTrainingTime: 3600,
      autoDeployThreshold: 0.90,
    }),
    requestContext: {
      authorizer: {
        claims: {
          sub: 'test-user-123',
        },
      },
    } as any,
  };

  const mockScheduledEvent: ScheduledEvent = {
    id: 'test-event-id',
    'detail-type': 'Scheduled Event',
    source: 'aws.events',
    account: '123456789012',
    time: '2024-01-01T00:00:00Z',
    region: 'us-east-1',
    detail: {},
    version: '0',
    resources: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Enhanced Retraining Functionality', () => {
    it('should handle retraining request successfully', async () => {
      const result = await handler(mockAPIGatewayEvent as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.jobId).toBe('test-job-123');
      expect(responseBody.data.status).toBe('completed');
      expect(responseBody.data.metrics.accuracy).toBe(0.92);
    });

    it('should handle data quality assessment request', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'GET',
        path: '/api/v1/ml/training/data-quality',
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.totalSamples).toBe(1000);
      expect(responseBody.data.dataQualityScore).toBe(0.85);
    });

    it('should handle model deployment request', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/training/deploy',
        body: JSON.stringify({
          modelName: 'test-model',
          modelArtifactUrl: 's3://bucket/model.tar.gz',
          endpointName: 'test-endpoint',
          instanceType: 'ml.t2.medium',
          instanceCount: 1,
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data.endpointName).toBe('test-endpoint');
      expect(responseBody.data.endpointStatus).toBe('InService');
    });

    it('should handle list endpoints request', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'GET',
        path: '/api/v1/ml/training/endpoints',
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(200);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.success).toBe(true);
      expect(responseBody.data).toHaveLength(1);
      expect(responseBody.data[0].endpointName).toBe('endpoint-1');
    });

    it('should handle scheduled retraining event', async () => {
      // This should not throw an error and should complete successfully
      await expect(handler(mockScheduledEvent)).resolves.toBeUndefined();
    });

    it('should handle invalid deployment request', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'POST',
        path: '/api/v1/ml/training/deploy',
        body: JSON.stringify({
          // Missing required fields
          modelName: 'test-model',
        }),
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(400);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toContain('modelArtifactUrl');
    });

    it('should handle CORS preflight request', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'OPTIONS',
        body: null,
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(200);
      expect(result.headers?.['Access-Control-Allow-Origin']).toBe('*');
      expect(result.headers?.['Access-Control-Allow-Methods']).toContain('POST');
    });

    it('should handle unauthorized request', async () => {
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

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(401);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toContain('Unauthorized');
    });

    it('should handle unsupported HTTP method', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        httpMethod: 'DELETE',
        path: '/api/v1/ml/training/unknown',
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(405);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toBe('Method not allowed');
    });
  });

  describe('Error Handling', () => {
    it('should handle service errors gracefully', async () => {
      // Mock service to throw error
      const { ModelRetrainingPipeline } = require('../../services/model-retraining-pipeline');
      const mockPipeline = new ModelRetrainingPipeline();
      mockPipeline.triggerRetraining.mockRejectedValue(new Error('Service unavailable'));

      const result = await handler(mockAPIGatewayEvent as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(500);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toBe('Internal server error');
    });

    it('should handle invalid JSON in request body', async () => {
      const event = {
        ...mockAPIGatewayEvent,
        body: 'invalid json',
      };

      const result = await handler(event as APIGatewayProxyEvent) as APIGatewayProxyResult;

      expect(result.statusCode).toBe(500);
      
      const responseBody = JSON.parse(result.body);
      expect(responseBody.error).toBe('Internal server error');
    });
  });
});