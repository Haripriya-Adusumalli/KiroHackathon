import { ABTestingService } from '../ab-testing-service';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

// Mock AWS clients
const dynamoMock = mockClient(DynamoDBDocumentClient);
const cloudWatchMock = mockClient(CloudWatchClient);

// Mock environment variables
process.env.AWS_REGION = 'us-east-1';
process.env.AB_TEST_TABLE_NAME = 'test-ab-tests';
process.env.FEEDBACK_TABLE_NAME = 'test-feedback';
process.env.METRICS_TABLE_NAME = 'test-metrics';

describe('ABTestingService', () => {
  let service: ABTestingService;

  beforeEach(() => {
    service = new ABTestingService();
    dynamoMock.reset();
    cloudWatchMock.reset();
  });

  describe('createABTest', () => {
    it('should create a new A/B test successfully', async () => {
      // Mock no existing active test
      dynamoMock.on(GetCommand).resolves({ Item: null });
      dynamoMock.on(PutCommand).resolves({});

      const config = {
        testId: 'test-123',
        testType: 'classification' as const,
        modelAEndpoint: 'model-a-endpoint',
        modelBEndpoint: 'model-b-endpoint',
        trafficSplit: 50,
        isActive: true,
        startDate: '2024-01-01T00:00:00Z',
        description: 'Test classification models',
        successMetrics: ['accuracy', 'user_feedback'],
        minimumSampleSize: 100,
      };

      await service.createABTest(config);

      expect(dynamoMock.commandCalls(GetCommand)).toHaveLength(1);
      expect(dynamoMock.commandCalls(PutCommand)).toHaveLength(3); // Config + 2 metric initializations
    });

    it('should throw error if active test already exists', async () => {
      // Mock existing active test
      dynamoMock.on(GetCommand).resolves({
        Item: {
          testType: 'classification',
          testId: 'existing-test',
          isActive: true,
        },
      });

      const config = {
        testId: 'test-123',
        testType: 'classification' as const,
        modelAEndpoint: 'model-a-endpoint',
        modelBEndpoint: 'model-b-endpoint',
        trafficSplit: 50,
        isActive: true,
        startDate: '2024-01-01T00:00:00Z',
        successMetrics: ['accuracy'],
        minimumSampleSize: 100,
      };

      await expect(service.createABTest(config)).rejects.toThrow(
        'Active A/B test already exists for type: classification'
      );
    });

    it('should validate configuration parameters', async () => {
      const invalidConfig = {
        testId: '', // Invalid: empty testId
        testType: 'classification' as const,
        modelAEndpoint: 'model-a-endpoint',
        modelBEndpoint: 'model-b-endpoint',
        trafficSplit: 50,
        isActive: true,
        startDate: '2024-01-01T00:00:00Z',
        successMetrics: ['accuracy'],
        minimumSampleSize: 100,
      };

      await expect(service.createABTest(invalidConfig)).rejects.toThrow(
        'testId, modelAEndpoint, and modelBEndpoint are required'
      );
    });

    it('should validate traffic split range', async () => {
      dynamoMock.on(GetCommand).resolves({ Item: null });

      const invalidConfig = {
        testId: 'test-123',
        testType: 'classification' as const,
        modelAEndpoint: 'model-a-endpoint',
        modelBEndpoint: 'model-b-endpoint',
        trafficSplit: 150, // Invalid: > 100
        isActive: true,
        startDate: '2024-01-01T00:00:00Z',
        successMetrics: ['accuracy'],
        minimumSampleSize: 100,
      };

      await expect(service.createABTest(invalidConfig)).rejects.toThrow(
        'trafficSplit must be between 0 and 100'
      );
    });
  });

  describe('getActiveABTest', () => {
    it('should return active A/B test', async () => {
      const activeTest = {
        testType: 'classification',
        testId: 'test-123',
        isActive: true,
        startDate: '2024-01-01T00:00:00Z',
        modelAEndpoint: 'model-a-endpoint',
        modelBEndpoint: 'model-b-endpoint',
        trafficSplit: 50,
      };

      dynamoMock.on(GetCommand).resolves({ Item: activeTest });

      const result = await service.getActiveABTest('classification');

      expect(result).toEqual(activeTest);
      expect(dynamoMock.commandCalls(GetCommand)).toHaveLength(1);
    });

    it('should return null for inactive test', async () => {
      dynamoMock.on(GetCommand).resolves({
        Item: {
          testType: 'classification',
          testId: 'test-123',
          isActive: false,
        },
      });

      const result = await service.getActiveABTest('classification');

      expect(result).toBeNull();
    });

    it('should deactivate expired test', async () => {
      const expiredTest = {
        testType: 'classification',
        testId: 'test-123',
        isActive: true,
        startDate: '2024-01-01T00:00:00Z',
        endDate: '2024-01-02T00:00:00Z', // Expired
      };

      dynamoMock.on(GetCommand).resolves({ Item: expiredTest });
      dynamoMock.on(UpdateCommand).resolves({});

      const result = await service.getActiveABTest('classification');

      expect(result).toBeNull();
      expect(dynamoMock.commandCalls(UpdateCommand)).toHaveLength(1);
    });
  });

  describe('recordPrediction', () => {
    it('should record prediction and update metrics', async () => {
      // Mock current metrics
      dynamoMock.on(GetCommand).resolves({
        Item: {
          testId: 'test-123',
          modelVersion: 'model-a',
          totalPredictions: 10,
          averageConfidence: 0.8,
          averageInferenceTime: 100,
        },
      });

      dynamoMock.on(PutCommand).resolves({});
      dynamoMock.on(UpdateCommand).resolves({});
      cloudWatchMock.on(PutMetricDataCommand).resolves({});

      const prediction = {
        confidence: 0.9,
        inferenceTime: 120,
        isActionable: true,
      };

      await service.recordPrediction('test-123', 'model-a', prediction, 'user-123', 'email-456');

      expect(dynamoMock.commandCalls(UpdateCommand)).toHaveLength(1);
      expect(dynamoMock.commandCalls(PutCommand)).toHaveLength(1);
      expect(cloudWatchMock.commandCalls(PutMetricDataCommand)).toHaveLength(1);
    });
  });

  describe('recordFeedback', () => {
    it('should record feedback and update metrics', async () => {
      // Mock current metrics
      dynamoMock.on(GetCommand).resolves({
        Item: {
          testId: 'test-123',
          modelVersion: 'model-a',
          userFeedbackCount: 5,
          correctPredictions: 4,
          positiveFeeback: 4,
          negativeFeeback: 1,
        },
      });

      dynamoMock.on(UpdateCommand).resolves({});

      await service.recordFeedback('test-123', 'model-a', 'correct', 'user-123', 'email-456');

      expect(dynamoMock.commandCalls(UpdateCommand)).toHaveLength(1);
      
      // Verify the update expression includes feedback metrics
      const updateCall = dynamoMock.commandCalls(UpdateCommand)[0];
      expect(updateCall.args[0].input.UpdateExpression).toContain('userFeedbackCount');
      expect(updateCall.args[0].input.UpdateExpression).toContain('correctPredictions');
    });
  });

  describe('analyzeABTestResults', () => {
    it('should analyze results and determine winner', async () => {
      // Mock metrics for both models
      dynamoMock.on(GetCommand)
        .resolvesOnce({
          Item: {
            testId: 'test-123',
            modelVersion: 'model-a',
            totalPredictions: 100,
            correctPredictions: 85,
            accuracy: 0.85,
            userFeedbackCount: 100,
            averageConfidence: 0.8,
            averageInferenceTime: 100,
          },
        })
        .resolvesOnce({
          Item: {
            testId: 'test-123',
            modelVersion: 'model-b',
            totalPredictions: 100,
            correctPredictions: 90,
            accuracy: 0.90,
            userFeedbackCount: 100,
            averageConfidence: 0.85,
            averageInferenceTime: 110,
          },
        });

      const results = await service.analyzeABTestResults('test-123');

      expect(results.testId).toBe('test-123');
      expect(results.winner).toBe('model-b');
      expect(results.statisticalSignificance).toBe(true);
      expect(results.modelAMetrics.accuracy).toBe(0.85);
      expect(results.modelBMetrics.accuracy).toBe(0.90);
      expect(results.recommendation).toContain('model-b');
    });

    it('should handle insufficient sample size', async () => {
      // Mock metrics with small sample size
      dynamoMock.on(GetCommand)
        .resolvesOnce({
          Item: {
            testId: 'test-123',
            modelVersion: 'model-a',
            totalPredictions: 20,
            correctPredictions: 17,
            accuracy: 0.85,
            userFeedbackCount: 20,
          },
        })
        .resolvesOnce({
          Item: {
            testId: 'test-123',
            modelVersion: 'model-b',
            totalPredictions: 20,
            correctPredictions: 18,
            accuracy: 0.90,
            userFeedbackCount: 20,
          },
        });

      const results = await service.analyzeABTestResults('test-123');

      expect(results.statisticalSignificance).toBe(false);
      expect(results.winner).toBe('inconclusive');
      expect(results.recommendation).toContain('running the test longer');
    });
  });

  describe('deactivateABTest', () => {
    it('should deactivate A/B test', async () => {
      dynamoMock.on(UpdateCommand).resolves({});

      await service.deactivateABTest('classification');

      expect(dynamoMock.commandCalls(UpdateCommand)).toHaveLength(1);
      
      const updateCall = dynamoMock.commandCalls(UpdateCommand)[0];
      expect(updateCall.args[0].input.UpdateExpression).toContain('isActive = :isActive');
      expect(updateCall.args[0].input.ExpressionAttributeValues[':isActive']).toBe(false);
    });
  });

  describe('getAllABTests', () => {
    it('should return all A/B tests', async () => {
      const tests = [
        {
          testType: 'classification',
          testId: 'test-1',
          isActive: true,
        },
        {
          testType: 'summarization',
          testId: 'test-2',
          isActive: false,
        },
      ];

      dynamoMock.on(ScanCommand).resolves({ Items: tests });

      const result = await service.getAllABTests();

      expect(result).toEqual(tests);
      expect(dynamoMock.commandCalls(ScanCommand)).toHaveLength(1);
    });
  });

  describe('statistical significance calculation', () => {
    it('should calculate statistical significance correctly', async () => {
      // Test with significant difference
      dynamoMock.on(GetCommand)
        .resolvesOnce({
          Item: {
            testId: 'test-123',
            modelVersion: 'model-a',
            totalPredictions: 1000,
            correctPredictions: 800,
            accuracy: 0.80,
            userFeedbackCount: 1000,
          },
        })
        .resolvesOnce({
          Item: {
            testId: 'test-123',
            modelVersion: 'model-b',
            totalPredictions: 1000,
            correctPredictions: 900,
            accuracy: 0.90,
            userFeedbackCount: 1000,
          },
        });

      const results = await service.analyzeABTestResults('test-123');

      expect(results.statisticalSignificance).toBe(true);
      expect(results.pValue).toBeLessThan(0.05);
      expect(results.effectSize).toBeGreaterThan(0);
    });
  });
});