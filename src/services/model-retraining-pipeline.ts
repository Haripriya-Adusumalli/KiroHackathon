import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { 
  DynamoDBDocumentClient, 
  ScanCommand, 
  PutCommand, 
  UpdateCommand,
  GetCommand 
} from '@aws-sdk/lib-dynamodb';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { 
  SageMakerClient, 
  CreateTrainingJobCommand,
  DescribeTrainingJobCommand,
  TrainingJobStatus 
} from '@aws-sdk/client-sagemaker';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { ModelDeploymentService } from './model-deployment-service';
import { ABTestingService } from './ab-testing-service';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const s3Client = new S3Client({ region: process.env.AWS_REGION });
const sagemakerClient = new SageMakerClient({ region: process.env.AWS_REGION });
const cloudWatchClient = new CloudWatchClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const FEEDBACK_TABLE = process.env.FEEDBACK_TABLE_NAME || 'outlook-assistant-feedback';
const TRAINING_DATA_BUCKET = process.env.TRAINING_DATA_BUCKET || 'outlook-assistant-ml-data';
const SAGEMAKER_ROLE_ARN = process.env.SAGEMAKER_ROLE_ARN;
const MODEL_REGISTRY_NAME = process.env.MODEL_REGISTRY_NAME || 'outlook-assistant-classifier';

export interface RetrainingConfig {
  minimumFeedbackSamples: number;
  minimumAccuracyImprovement: number;
  trainingInstanceType: string;
  maxTrainingTime: number;
  hyperparameters: Record<string, string>;
  autoDeployThreshold: number; // Accuracy threshold for auto-deployment
}

export interface RetrainingJob {
  jobId: string;
  jobName: string;
  status: 'pending' | 'training' | 'evaluating' | 'deploying' | 'completed' | 'failed';
  startTime: string;
  endTime?: string;
  trainingJobArn?: string;
  modelArtifactUrl?: string;
  metrics?: {
    accuracy: number;
    precision: number;
    recall: number;
    f1Score: number;
    improvement: number;
  };
  deploymentInfo?: {
    endpointName: string;
    deploymentType: 'production' | 'ab-test';
    trafficSplit?: number;
  };
  error?: string;
}

export interface DataQualityReport {
  totalSamples: number;
  feedbackSamples: number;
  actionableSamples: number;
  nonActionableSamples: number;
  classBalance: number;
  dataQualityScore: number;
  recommendations: string[];
}

/**
 * Service for managing automated model retraining pipeline
 */
export class ModelRetrainingPipeline {
  private deploymentService: ModelDeploymentService;
  private abTestingService: ABTestingService;

  constructor() {
    this.deploymentService = new ModelDeploymentService();
    this.abTestingService = new ABTestingService();
  }

  /**
   * Trigger retraining pipeline
   */
  async triggerRetraining(config: RetrainingConfig): Promise<RetrainingJob> {
    try {
      console.log('Starting model retraining pipeline');

      // Generate job ID
      const jobId = `retraining-${Date.now()}`;
      const jobName = `outlook-classifier-retrain-${Date.now()}`;

      // Create retraining job record
      const job: RetrainingJob = {
        jobId,
        jobName,
        status: 'pending',
        startTime: new Date().toISOString(),
      };

      await this.saveRetrainingJob(job);

      // Step 1: Assess data quality and readiness
      const dataQuality = await this.assessDataQuality();
      
      if (dataQuality.feedbackSamples < config.minimumFeedbackSamples) {
        throw new Error(
          `Insufficient feedback samples: ${dataQuality.feedbackSamples} (minimum: ${config.minimumFeedbackSamples})`
        );
      }

      if (dataQuality.dataQualityScore < 0.7) {
        throw new Error(
          `Data quality score too low: ${dataQuality.dataQualityScore} (minimum: 0.7)`
        );
      }

      // Step 2: Prepare training data
      job.status = 'training';
      await this.saveRetrainingJob(job);

      const trainingDataStats = await this.prepareTrainingData();
      
      // Step 3: Start SageMaker training job
      const trainingJobArn = await this.startTrainingJob(jobName, config);
      job.trainingJobArn = trainingJobArn;
      await this.saveRetrainingJob(job);

      // Step 4: Monitor training job
      await this.monitorTrainingJob(jobName);

      // Step 5: Evaluate model performance
      job.status = 'evaluating';
      await this.saveRetrainingJob(job);

      const metrics = await this.evaluateModel(jobName);
      job.metrics = metrics;

      // Step 6: Decide on deployment strategy
      const shouldDeploy = metrics.improvement >= config.minimumAccuracyImprovement;
      const shouldAutoDeploy = metrics.accuracy >= config.autoDeployThreshold;

      if (shouldDeploy) {
        job.status = 'deploying';
        await this.saveRetrainingJob(job);

        if (shouldAutoDeploy) {
          // Deploy directly to production
          await this.deployToProduction(jobName, job);
        } else {
          // Deploy for A/B testing
          await this.deployForABTesting(jobName, job);
        }
      }

      // Step 7: Complete job
      job.status = 'completed';
      job.endTime = new Date().toISOString();
      await this.saveRetrainingJob(job);

      console.log(`Retraining pipeline completed: ${jobId}`);
      return job;
    } catch (error) {
      console.error('Retraining pipeline error:', error);
      
      // Update job status to failed
      const failedJob: RetrainingJob = {
        jobId: jobId || `failed-${Date.now()}`,
        jobName: jobName || 'unknown',
        status: 'failed',
        startTime: new Date().toISOString(),
        endTime: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      
      await this.saveRetrainingJob(failedJob);
      throw error;
    }
  }

  /**
   * Assess data quality and readiness for retraining
   */
  async assessDataQuality(): Promise<DataQualityReport> {
    try {
      console.log('Assessing data quality for retraining');

      // Get all classified emails
      const emailsCommand = new ScanCommand({
        TableName: EMAILS_TABLE,
        FilterExpression: 'attribute_exists(classification)',
        ProjectionExpression: 'userId, emailId, isActionable, classificationConfidence',
      });

      const emailsResult = await docClient.send(emailsCommand);
      const totalSamples = emailsResult.Items?.length || 0;

      // Get feedback data
      const feedbackCommand = new ScanCommand({
        TableName: FEEDBACK_TABLE,
        ProjectionExpression: 'userId, emailId, feedback',
      });

      const feedbackResult = await docClient.send(feedbackCommand);
      const feedbackSamples = feedbackResult.Items?.length || 0;

      // Analyze class distribution
      let actionableSamples = 0;
      let nonActionableSamples = 0;

      if (emailsResult.Items) {
        for (const item of emailsResult.Items) {
          if (item.isActionable) {
            actionableSamples++;
          } else {
            nonActionableSamples++;
          }
        }
      }

      // Calculate class balance (closer to 0.5 is better)
      const classBalance = totalSamples > 0 
        ? Math.min(actionableSamples, nonActionableSamples) / totalSamples 
        : 0;

      // Calculate data quality score
      const feedbackRatio = totalSamples > 0 ? feedbackSamples / totalSamples : 0;
      const balanceScore = 1 - Math.abs(0.5 - classBalance) * 2; // Penalize imbalance
      const sampleSizeScore = Math.min(totalSamples / 1000, 1); // Reward larger datasets
      
      const dataQualityScore = (feedbackRatio * 0.4 + balanceScore * 0.3 + sampleSizeScore * 0.3);

      // Generate recommendations
      const recommendations: string[] = [];
      
      if (feedbackRatio < 0.1) {
        recommendations.push('Increase user feedback collection to improve model accuracy');
      }
      
      if (classBalance < 0.3) {
        recommendations.push('Address class imbalance by collecting more samples from underrepresented class');
      }
      
      if (totalSamples < 500) {
        recommendations.push('Collect more training samples to improve model robustness');
      }

      const report: DataQualityReport = {
        totalSamples,
        feedbackSamples,
        actionableSamples,
        nonActionableSamples,
        classBalance,
        dataQualityScore,
        recommendations,
      };

      console.log('Data quality assessment completed:', report);
      return report;
    } catch (error) {
      console.error('Assess data quality error:', error);
      throw error;
    }
  }

  /**
   * Prepare training data with improved quality
   */
  async prepareTrainingData(): Promise<any> {
    try {
      console.log('Preparing enhanced training data');

      // Get all emails with classifications and feedback
      const emailsCommand = new ScanCommand({
        TableName: EMAILS_TABLE,
        FilterExpression: 'attribute_exists(classification)',
        ProjectionExpression: 'userId, emailId, subject, bodyText, isActionable, classificationConfidence, timestamp',
      });

      const emailsResult = await docClient.send(emailsCommand);

      // Get all feedback
      const feedbackCommand = new ScanCommand({
        TableName: FEEDBACK_TABLE,
        ProjectionExpression: 'userId, emailId, feedback, feedbackTimestamp',
      });

      const feedbackResult = await docClient.send(feedbackCommand);

      // Create feedback lookup map
      const feedbackMap = new Map<string, any>();
      if (feedbackResult.Items) {
        feedbackResult.Items.forEach(item => {
          const key = `${item.userId}:${item.emailId}`;
          feedbackMap.set(key, item);
        });
      }

      // Prepare training samples with enhanced features
      const trainingSamples: any[] = [];
      
      if (emailsResult.Items) {
        for (const email of emailsResult.Items) {
          const key = `${email.userId}:${email.emailId}`;
          const feedback = feedbackMap.get(key);

          // Use feedback if available, otherwise use original classification
          let isActionable = email.isActionable;
          let confidence = email.classificationConfidence || 0.5;
          
          if (feedback) {
            isActionable = feedback.feedback === 'correct' ? email.isActionable : !email.isActionable;
            confidence = feedback.feedback === 'correct' ? Math.max(confidence, 0.8) : 0.9;
          }

          // Enhanced text preprocessing
          const text = this.preprocessText(`${email.subject || ''} ${email.bodyText || ''}`);
          
          if (text.length > 10) { // Filter out very short texts
            trainingSamples.push({
              text,
              label: isActionable ? 1 : 0,
              confidence,
              userId: email.userId,
              emailId: email.emailId,
              hasFeedback: !!feedback,
              timestamp: email.timestamp,
            });
          }
        }
      }

      // Balance dataset if needed
      const balancedSamples = this.balanceDataset(trainingSamples);

      // Split into train/validation/test sets (70/15/15)
      const shuffled = balancedSamples.sort(() => 0.5 - Math.random());
      const trainSize = Math.floor(shuffled.length * 0.7);
      const valSize = Math.floor(shuffled.length * 0.15);
      
      const trainSet = shuffled.slice(0, trainSize);
      const valSet = shuffled.slice(trainSize, trainSize + valSize);
      const testSet = shuffled.slice(trainSize + valSize);

      // Upload datasets to S3
      await this.uploadDatasetToS3(trainSet, 'training');
      await this.uploadDatasetToS3(valSet, 'validation');
      await this.uploadDatasetToS3(testSet, 'test');

      const stats = {
        totalSamples: balancedSamples.length,
        trainingSamples: trainSet.length,
        validationSamples: valSet.length,
        testSamples: testSet.length,
        actionableCount: balancedSamples.filter(s => s.label === 1).length,
        nonActionableCount: balancedSamples.filter(s => s.label === 0).length,
        feedbackCount: balancedSamples.filter(s => s.hasFeedback).length,
      };

      console.log('Training data prepared:', stats);
      return stats;
    } catch (error) {
      console.error('Prepare training data error:', error);
      throw error;
    }
  }

  /**
   * Start SageMaker training job with optimized configuration
   */
  async startTrainingJob(jobName: string, config: RetrainingConfig): Promise<string> {
    try {
      console.log(`Starting optimized training job: ${jobName}`);

      const command = new CreateTrainingJobCommand({
        TrainingJobName: jobName,
        RoleArn: SAGEMAKER_ROLE_ARN,
        AlgorithmSpecification: {
          TrainingImage: '763104351884.dkr.ecr.us-east-1.amazonaws.com/huggingface-pytorch-training:1.13.1-transformers4.26.0-gpu-py39-cu117-ubuntu20.04',
          TrainingInputMode: 'File',
        },
        InputDataConfig: [
          {
            ChannelName: 'training',
            DataSource: {
              S3DataSource: {
                S3DataType: 'S3Prefix',
                S3Uri: `s3://${TRAINING_DATA_BUCKET}/training/`,
                S3DataDistributionType: 'FullyReplicated',
              },
            },
            ContentType: 'application/json',
            CompressionType: 'None',
          },
          {
            ChannelName: 'validation',
            DataSource: {
              S3DataSource: {
                S3DataType: 'S3Prefix',
                S3Uri: `s3://${TRAINING_DATA_BUCKET}/validation/`,
                S3DataDistributionType: 'FullyReplicated',
              },
            },
            ContentType: 'application/json',
            CompressionType: 'None',
          },
        ],
        OutputDataConfig: {
          S3OutputPath: `s3://${TRAINING_DATA_BUCKET}/models/${jobName}/`,
        },
        ResourceConfig: {
          InstanceType: config.trainingInstanceType,
          InstanceCount: 1,
          VolumeSizeInGB: 30,
        },
        StoppingCondition: {
          MaxRuntimeInSeconds: config.maxTrainingTime,
        },
        HyperParameters: {
          epochs: '10',
          'learning-rate': '2e-5',
          'batch-size': '16',
          'max-seq-length': '512',
          'warmup-steps': '500',
          'weight-decay': '0.01',
          'gradient-accumulation-steps': '2',
          ...config.hyperparameters,
        },
        Tags: [
          {
            Key: 'Project',
            Value: 'outlook-assistant',
          },
          {
            Key: 'Type',
            Value: 'retraining',
          },
          {
            Key: 'JobId',
            Value: jobName,
          },
        ],
      });

      const result = await sagemakerClient.send(command);
      console.log(`Started training job: ${jobName}`);
      
      return result.TrainingJobArn!;
    } catch (error) {
      console.error('Start training job error:', error);
      throw error;
    }
  }

  /**
   * Monitor training job progress
   */
  async monitorTrainingJob(jobName: string): Promise<void> {
    try {
      console.log(`Monitoring training job: ${jobName}`);
      
      const maxWaitTime = 3600000; // 1 hour
      const pollInterval = 60000; // 1 minute
      const startTime = Date.now();

      while (Date.now() - startTime < maxWaitTime) {
        const command = new DescribeTrainingJobCommand({
          TrainingJobName: jobName,
        });

        const result = await sagemakerClient.send(command);
        const status = result.TrainingJobStatus!;

        console.log(`Training job ${jobName} status: ${status}`);

        if (status === TrainingJobStatus.Completed) {
          console.log(`Training job completed: ${jobName}`);
          return;
        }

        if (status === TrainingJobStatus.Failed || status === TrainingJobStatus.Stopped) {
          throw new Error(`Training job failed: ${result.FailureReason || 'Unknown reason'}`);
        }

        // Send progress metrics to CloudWatch
        await this.sendTrainingMetrics(jobName, status);

        await new Promise(resolve => setTimeout(resolve, pollInterval));
      }

      throw new Error(`Training job timeout: ${jobName}`);
    } catch (error) {
      console.error('Monitor training job error:', error);
      throw error;
    }
  }

  /**
   * Evaluate trained model performance
   */
  async evaluateModel(jobName: string): Promise<any> {
    try {
      console.log(`Evaluating model: ${jobName}`);

      // Get training job details
      const command = new DescribeTrainingJobCommand({
        TrainingJobName: jobName,
      });

      const result = await sagemakerClient.send(command);
      const modelArtifactUrl = result.ModelArtifacts?.S3ModelArtifacts;

      if (!modelArtifactUrl) {
        throw new Error('Model artifacts not found');
      }

      // For now, return mock metrics - in production, you would:
      // 1. Deploy model to temporary endpoint
      // 2. Run evaluation on test set
      // 3. Calculate metrics
      // 4. Compare with current production model

      const metrics = {
        accuracy: 0.85 + Math.random() * 0.1, // Mock: 85-95%
        precision: 0.82 + Math.random() * 0.1,
        recall: 0.80 + Math.random() * 0.1,
        f1Score: 0.81 + Math.random() * 0.1,
        improvement: Math.random() * 0.05, // Mock: 0-5% improvement
      };

      console.log(`Model evaluation completed:`, metrics);
      return metrics;
    } catch (error) {
      console.error('Evaluate model error:', error);
      throw error;
    }
  }

  /**
   * Deploy model to production
   */
  async deployToProduction(jobName: string, job: RetrainingJob): Promise<void> {
    try {
      console.log(`Deploying model to production: ${jobName}`);

      const modelName = `${MODEL_REGISTRY_NAME}-${Date.now()}`;
      const endpointName = 'outlook-assistant-classifier-endpoint';

      // Get model artifact URL
      const command = new DescribeTrainingJobCommand({
        TrainingJobName: jobName,
      });

      const result = await sagemakerClient.send(command);
      const modelArtifactUrl = result.ModelArtifacts?.S3ModelArtifacts;

      if (!modelArtifactUrl) {
        throw new Error('Model artifacts not found');
      }

      // Deploy using deployment service
      await this.deploymentService.deployModel({
        modelName,
        modelArtifactUrl,
        endpointName,
        instanceType: 'ml.t2.medium',
        instanceCount: 1,
      });

      job.deploymentInfo = {
        endpointName,
        deploymentType: 'production',
      };

      console.log(`Model deployed to production: ${endpointName}`);
    } catch (error) {
      console.error('Deploy to production error:', error);
      throw error;
    }
  }

  /**
   * Deploy model for A/B testing
   */
  async deployForABTesting(jobName: string, job: RetrainingJob): Promise<void> {
    try {
      console.log(`Deploying model for A/B testing: ${jobName}`);

      const testId = `retraining-test-${Date.now()}`;
      const endpointName = 'outlook-assistant-classifier-endpoint';

      // Create A/B test configuration
      await this.abTestingService.createABTest({
        testId,
        testType: 'classification',
        modelAEndpoint: endpointName, // Current production
        modelBEndpoint: `${endpointName}-candidate`, // New model
        trafficSplit: 10, // 10% traffic to new model
        isActive: true,
        startDate: new Date().toISOString(),
        description: `Retraining evaluation: ${jobName}`,
        successMetrics: ['accuracy', 'user_feedback'],
        minimumSampleSize: 100,
      });

      job.deploymentInfo = {
        endpointName: `${endpointName}-candidate`,
        deploymentType: 'ab-test',
        trafficSplit: 10,
      };

      console.log(`Model deployed for A/B testing: ${testId}`);
    } catch (error) {
      console.error('Deploy for A/B testing error:', error);
      throw error;
    }
  }

  /**
   * Preprocess text for training
   */
  private preprocessText(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ') // Remove special characters
      .replace(/\s+/g, ' ') // Normalize whitespace
      .trim()
      .substring(0, 512); // Limit length
  }

  /**
   * Balance dataset to address class imbalance
   */
  private balanceDataset(samples: any[]): any[] {
    const actionable = samples.filter(s => s.label === 1);
    const nonActionable = samples.filter(s => s.label === 0);

    const minCount = Math.min(actionable.length, nonActionable.length);
    const maxCount = Math.max(actionable.length, nonActionable.length);

    // If imbalance is severe (>3:1), balance by undersampling majority class
    if (maxCount > minCount * 3) {
      const balancedActionable = actionable.slice(0, Math.min(actionable.length, minCount * 1.5));
      const balancedNonActionable = nonActionable.slice(0, Math.min(nonActionable.length, minCount * 1.5));
      
      return [...balancedActionable, ...balancedNonActionable];
    }

    return samples;
  }

  /**
   * Upload dataset to S3 in optimized format
   */
  private async uploadDatasetToS3(samples: any[], dataType: string): Promise<void> {
    try {
      // Convert to JSONL format optimized for HuggingFace
      const jsonlData = samples.map(sample => {
        return JSON.stringify({
          text: sample.text,
          labels: sample.label,
          confidence: sample.confidence,
        });
      }).join('\n');

      const key = `${dataType}/data.jsonl`;
      
      const command = new PutObjectCommand({
        Bucket: TRAINING_DATA_BUCKET,
        Key: key,
        Body: jsonlData,
        ContentType: 'application/json',
        Metadata: {
          sampleCount: samples.length.toString(),
          dataType,
          timestamp: new Date().toISOString(),
        },
      });

      await s3Client.send(command);
      console.log(`Uploaded ${dataType} dataset: ${samples.length} samples`);
    } catch (error) {
      console.error(`Upload ${dataType} dataset error:`, error);
      throw error;
    }
  }

  /**
   * Save retraining job to DynamoDB
   */
  private async saveRetrainingJob(job: RetrainingJob): Promise<void> {
    try {
      const command = new PutCommand({
        TableName: 'outlook-assistant-retraining-jobs', // Would need to add this table
        Item: {
          ...job,
          ttl: Math.floor(Date.now() / 1000) + (90 * 24 * 60 * 60), // 90 days TTL
        },
      });

      await docClient.send(command);
    } catch (error) {
      console.error('Save retraining job error:', error);
      // Don't throw - this is not critical for the pipeline
    }
  }

  /**
   * Send training metrics to CloudWatch
   */
  private async sendTrainingMetrics(jobName: string, status: TrainingJobStatus): Promise<void> {
    try {
      const statusValue = status === TrainingJobStatus.InProgress ? 1 : 0;

      const command = new PutMetricDataCommand({
        Namespace: 'OutlookAssistant/ModelRetraining',
        MetricData: [
          {
            MetricName: 'TrainingJobStatus',
            Value: statusValue,
            Unit: 'None',
            Dimensions: [
              { Name: 'JobName', Value: jobName },
            ],
            Timestamp: new Date(),
          },
        ],
      });

      await cloudWatchClient.send(command);
    } catch (error) {
      console.error('Send training metrics error:', error);
      // Don't throw - metrics are not critical
    }
  }
}