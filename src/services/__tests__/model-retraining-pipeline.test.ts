import { ModelRetrainingPipeline } from '../model-retraining-pipeline';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, ScanCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { 
  SageMakerClient, 
  CreateTrainingJobCommand,
  DescribeTrainingJobCommand,
  TrainingJobStatus 
} from '@aws-sdk/client-sagemaker';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

// Mock AWS clients
const dynamoMock = mockClient(DynamoDBDocumentClient);
const s3Mock = mockClient(S3Client);
const sagemakerMock = mockClient(SageMakerClient);
const cloudWatchMock = mockClient(CloudWatchClient);

// Mock environment variables
process.env.AWS_REGION = 'us-east-1';
process.env.EMAILS_TABLE_NAME = 'test-emails';
process.env.FEEDBACK_TABLE_NAME = 'test-feedback';
process.env.TRAINING_DATA_BUCKET = 'test-training-bucket';
process.env.SAGEMAKER_ROLE_ARN = 'arn:aws:iam::123456789012:role/SageMakerRole';

describe('ModelRetrainingPipeline', () => {
  let pipeline: ModelRetrainingPipeline;

  beforeEach(() => {
    pipeline = new ModelRetrainingPipeline();
    dynamoMock.reset();
    s3Mock.reset();
    sagemakerMock.reset();
    cloudWatchMock.reset();
  });

  describe('assessDataQuality', () => {
    it('should assess data quality correctly', async () => {
      // Mock email data
      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [
          { userId: 'user1', emailId: 'email1', isActionable: true },
          { userId: 'user1', emailId: 'email2', isActionable: false },
          { userId: 'user1', emailId: 'email3', isActionable: true },
          { userId: 'user1', emailId: 'email4', isActionable: false },
        ],
      });

      // Mock feedback data
      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [
          { userId: 'user1', emailId: 'email1', feedback: 'correct' },
          { userId: 'user1', emailId: 'email2', feedback: 'incorrect' },
        ],
      });

      const report = await pipeline.assessDataQuality();

      expect(report.totalSamples).toBe(4);
      expect(report.feedbackSamples).toBe(2);
      expect(report.actionableSamples).toBe(2);
      expect(report.nonActionableSamples).toBe(2);
      expect(report.classBalance).toBe(0.5); // Perfect balance
      expect(report.dataQualityScore).toBeGreaterThan(0);
      expect(report.recommendations).toBeInstanceOf(Array);
    });

    it('should generate recommendations for poor data quality', async () => {
      // Mock imbalanced data with little feedback
      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [
          { userId: 'user1', emailId: 'email1', isActionable: true },
          { userId: 'user1', emailId: 'email2', isActionable: false },
          { userId: 'user1', emailId: 'email3', isActionable: false },
          { userId: 'user1', emailId: 'email4', isActionable: false },
          { userId: 'user1', emailId: 'email5', isActionable: false },
        ],
      });

      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [], // No feedback
      });

      const report = await pipeline.assessDataQuality();

      expect(report.classBalance).toBeLessThan(0.3);
      expect(report.recommendations).toContain('Increase user feedback collection to improve model accuracy');
      expect(report.recommendations).toContain('Address class imbalance by collecting more samples from underrepresented class');
    });
  });

  describe('prepareTrainingData', () => {
    it('should prepare and balance training data', async () => {
      // Mock email data
      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [
          {
            userId: 'user1',
            emailId: 'email1',
            subject: 'Important meeting',
            bodyText: 'Please respond by tomorrow',
            isActionable: true,
            classificationConfidence: 0.8,
          },
          {
            userId: 'user1',
            emailId: 'email2',
            subject: 'Newsletter',
            bodyText: 'Weekly updates from our team',
            isActionable: false,
            classificationConfidence: 0.9,
          },
        ],
      });

      // Mock feedback data
      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [
          { userId: 'user1', emailId: 'email1', feedback: 'correct' },
        ],
      });

      s3Mock.on(PutObjectCommand).resolves({});

      const stats = await pipeline.prepareTrainingData();

      expect(stats.totalSamples).toBeGreaterThan(0);
      expect(stats.trainingSamples).toBeGreaterThan(0);
      expect(stats.validationSamples).toBeGreaterThan(0);
      expect(stats.testSamples).toBeGreaterThan(0);
      expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(3); // train, val, test
    });

    it('should handle text preprocessing correctly', async () => {
      dynamoMock.on(ScanCommand).resolvesOnce({
        Items: [
          {
            userId: 'user1',
            emailId: 'email1',
            subject: 'Test Subject!!!',
            bodyText: 'Test   body   with   extra   spaces.',
            isActionable: true,
          },
        ],
      });

      dynamoMock.on(ScanCommand).resolvesOnce({ Items: [] });
      s3Mock.on(PutObjectCommand).resolves({});

      await pipeline.prepareTrainingData();

      // Verify S3 upload was called with processed text
      const s3Calls = s3Mock.commandCalls(PutObjectCommand);
      expect(s3Calls.length).toBeGreaterThan(0);
      
      // Check that the uploaded data contains processed text
      const uploadedData = s3Calls[0].args[0].input.Body as string;
      const firstLine = uploadedData.split('\n')[0];
      const parsedLine = JSON.parse(firstLine);
      
      expect(parsedLine.text).toContain('test subject');
      expect(parsedLine.text).toContain('test body');
      expect(parsedLine.text).not.toContain('!!!');
    });
  });

  describe('startTrainingJob', () => {
    it('should start SageMaker training job with correct configuration', async () => {
      sagemakerMock.on(CreateTrainingJobCommand).resolves({
        TrainingJobArn: 'arn:aws:sagemaker:us-east-1:123456789012:training-job/test-job',
      });

      const config = {
        minimumFeedbackSamples: 100,
        minimumAccuracyImprovement: 0.02,
        trainingInstanceType: 'ml.g4dn.xlarge',
        maxTrainingTime: 3600,
        hyperparameters: {
          epochs: '10',
          'learning-rate': '2e-5',
        },
        autoDeployThreshold: 0.90,
      };

      const jobArn = await pipeline.startTrainingJob('test-job', config);

      expect(jobArn).toBe('arn:aws:sagemaker:us-east-1:123456789012:training-job/test-job');
      expect(sagemakerMock.commandCalls(CreateTrainingJobCommand)).toHaveLength(1);

      // Verify training job configuration
      const createJobCall = sagemakerMock.commandCalls(CreateTrainingJobCommand)[0];
      const jobConfig = createJobCall.args[0].input;
      
      expect(jobConfig.TrainingJobName).toBe('test-job');
      expect(jobConfig.ResourceConfig?.InstanceType).toBe('ml.g4dn.xlarge');
      expect(jobConfig.StoppingCondition?.MaxRuntimeInSeconds).toBe(3600);
      expect(jobConfig.HyperParameters?.epochs).toBe('10');
      expect(jobConfig.HyperParameters?.['learning-rate']).toBe('2e-5');
    });
  });

  describe('monitorTrainingJob', () => {
    it('should monitor training job until completion', async () => {
      sagemakerMock.on(DescribeTrainingJobCommand)
        .resolvesOnce({
          TrainingJobName: 'test-job',
          TrainingJobStatus: TrainingJobStatus.InProgress,
        })
        .resolvesOnce({
          TrainingJobName: 'test-job',
          TrainingJobStatus: TrainingJobStatus.InProgress,
        })
        .resolves({
          TrainingJobName: 'test-job',
          TrainingJobStatus: TrainingJobStatus.Completed,
        });

      cloudWatchMock.on(PutMetricDataCommand).resolves({});

      await pipeline.monitorTrainingJob('test-job');

      expect(sagemakerMock.commandCalls(DescribeTrainingJobCommand)).toHaveLength(3);
      expect(cloudWatchMock.commandCalls(PutMetricDataCommand)).toHaveLength(2); // For InProgress statuses
    });

    it('should throw error for failed training job', async () => {
      sagemakerMock.on(DescribeTrainingJobCommand).resolves({
        TrainingJobName: 'test-job',
        TrainingJobStatus: TrainingJobStatus.Failed,
        FailureReason: 'Training failed due to insufficient data',
      });

      await expect(pipeline.monitorTrainingJob('test-job'))
        .rejects.toThrow('Training job failed: Training failed due to insufficient data');
    });
  });

  describe('evaluateModel', () => {
    it('should evaluate model and return metrics', async () => {
      sagemakerMock.on(DescribeTrainingJobCommand).resolves({
        TrainingJobName: 'test-job',
        TrainingJobStatus: TrainingJobStatus.Completed,
        ModelArtifacts: {
          S3ModelArtifacts: 's3://bucket/model.tar.gz',
        },
      });

      const metrics = await pipeline.evaluateModel('test-job');

      expect(metrics).toHaveProperty('accuracy');
      expect(metrics).toHaveProperty('precision');
      expect(metrics).toHaveProperty('recall');
      expect(metrics).toHaveProperty('f1Score');
      expect(metrics).toHaveProperty('improvement');
      expect(metrics.accuracy).toBeGreaterThan(0);
      expect(metrics.accuracy).toBeLessThanOrEqual(1);
    });

    it('should throw error if model artifacts not found', async () => {
      sagemakerMock.on(DescribeTrainingJobCommand).resolves({
        TrainingJobName: 'test-job',
        TrainingJobStatus: TrainingJobStatus.Completed,
        // Missing ModelArtifacts
      });

      await expect(pipeline.evaluateModel('test-job'))
        .rejects.toThrow('Model artifacts not found');
    });
  });

  describe('triggerRetraining', () => {
    it('should complete full retraining pipeline successfully', async () => {
      // Mock data quality assessment
      dynamoMock.on(ScanCommand)
        .resolvesOnce({
          Items: Array.from({ length: 200 }, (_, i) => ({
            userId: 'user1',
            emailId: `email${i}`,
            isActionable: i % 2 === 0,
            subject: `Subject ${i}`,
            bodyText: `Body text ${i}`,
          })),
        })
        .resolvesOnce({
          Items: Array.from({ length: 150 }, (_, i) => ({
            userId: 'user1',
            emailId: `email${i}`,
            feedback: 'correct',
          })),
        });

      // Mock training data preparation
      s3Mock.on(PutObjectCommand).resolves({});

      // Mock training job
      sagemakerMock.on(CreateTrainingJobCommand).resolves({
        TrainingJobArn: 'arn:aws:sagemaker:us-east-1:123456789012:training-job/test-job',
      });

      sagemakerMock.on(DescribeTrainingJobCommand).resolves({
        TrainingJobName: 'test-job',
        TrainingJobStatus: TrainingJobStatus.Completed,
        ModelArtifacts: {
          S3ModelArtifacts: 's3://bucket/model.tar.gz',
        },
      });

      // Mock job saving
      dynamoMock.on(PutCommand).resolves({});

      const config = {
        minimumFeedbackSamples: 100,
        minimumAccuracyImprovement: 0.02,
        trainingInstanceType: 'ml.g4dn.xlarge',
        maxTrainingTime: 3600,
        hyperparameters: {},
        autoDeployThreshold: 0.90,
      };

      const job = await pipeline.triggerRetraining(config);

      expect(job.status).toBe('completed');
      expect(job.jobId).toBeDefined();
      expect(job.jobName).toBeDefined();
      expect(job.startTime).toBeDefined();
      expect(job.endTime).toBeDefined();
      expect(job.metrics).toBeDefined();
    });

    it('should fail if insufficient feedback data', async () => {
      // Mock insufficient data
      dynamoMock.on(ScanCommand)
        .resolvesOnce({
          Items: Array.from({ length: 50 }, (_, i) => ({
            userId: 'user1',
            emailId: `email${i}`,
            isActionable: i % 2 === 0,
          })),
        })
        .resolvesOnce({
          Items: Array.from({ length: 10 }, (_, i) => ({
            userId: 'user1',
            emailId: `email${i}`,
            feedback: 'correct',
          })),
        });

      dynamoMock.on(PutCommand).resolves({});

      const config = {
        minimumFeedbackSamples: 100,
        minimumAccuracyImprovement: 0.02,
        trainingInstanceType: 'ml.g4dn.xlarge',
        maxTrainingTime: 3600,
        hyperparameters: {},
        autoDeployThreshold: 0.90,
      };

      await expect(pipeline.triggerRetraining(config))
        .rejects.toThrow('Insufficient feedback samples: 10 (minimum: 100)');
    });

    it('should fail if data quality score too low', async () => {
      // Mock poor quality data
      dynamoMock.on(ScanCommand)
        .resolvesOnce({
          Items: Array.from({ length: 200 }, (_, i) => ({
            userId: 'user1',
            emailId: `email${i}`,
            isActionable: i < 10, // Very imbalanced
          })),
        })
        .resolvesOnce({
          Items: Array.from({ length: 150 }, (_, i) => ({
            userId: 'user1',
            emailId: `email${i}`,
            feedback: 'correct',
          })),
        });

      dynamoMock.on(PutCommand).resolves({});

      const config = {
        minimumFeedbackSamples: 100,
        minimumAccuracyImprovement: 0.02,
        trainingInstanceType: 'ml.g4dn.xlarge',
        maxTrainingTime: 3600,
        hyperparameters: {},
        autoDeployThreshold: 0.90,
      };

      await expect(pipeline.triggerRetraining(config))
        .rejects.toThrow(/Data quality score too low/);
    });
  });
});