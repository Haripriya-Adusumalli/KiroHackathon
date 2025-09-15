import { APIGatewayProxyEvent, APIGatewayProxyResult, ScheduledEvent } from 'aws-lambda';
import { 
  SageMakerClient, 
  CreateTrainingJobCommand, 
  DescribeTrainingJobCommand,
  CreateModelCommand,
  CreateEndpointConfigCommand,
  CreateEndpointCommand,
  UpdateEndpointCommand,
  DescribeEndpointCommand
} from '@aws-sdk/client-sagemaker';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ApiResponse } from '../types';
import { ModelRetrainingPipeline, RetrainingConfig } from '../services/model-retraining-pipeline';
import { ModelDeploymentService } from '../services/model-deployment-service';

// AWS Clients
const sagemakerClient = new SageMakerClient({ region: process.env.AWS_REGION });
const s3Client = new S3Client({ region: process.env.AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);

// Services
const retrainingPipeline = new ModelRetrainingPipeline();
const deploymentService = new ModelDeploymentService();

// Environment variables
const TRAINING_DATA_BUCKET = process.env.TRAINING_DATA_BUCKET || 'outlook-assistant-ml-data';
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const FEEDBACK_TABLE = process.env.FEEDBACK_TABLE_NAME || 'outlook-assistant-feedback';
const SAGEMAKER_ROLE_ARN = process.env.SAGEMAKER_ROLE_ARN;
const MODEL_REGISTRY_NAME = process.env.MODEL_REGISTRY_NAME || 'outlook-assistant-classifier';

interface TrainingJobConfig {
  jobName: string;
  modelName: string;
  trainingDataPath: string;
  validationDataPath: string;
  outputPath: string;
  hyperparameters: Record<string, string>;
}

interface ModelMetrics {
  accuracy: number;
  precision: number;
  recall: number;
  f1Score: number;
  trainingLoss: number;
  validationLoss: number;
}

interface TrainingData {
  emailId: string;
  userId: string;
  subject: string;
  bodyText: string;
  isActionable: boolean;
  confidence: number;
  userFeedback?: 'correct' | 'incorrect';
  feedbackTimestamp?: string;
}

/**
 * Main Lambda handler for ML model training
 */
export const handler = async (
  event: APIGatewayProxyEvent | ScheduledEvent
): Promise<APIGatewayProxyResult | void> => {
  console.log('ML model trainer event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is a scheduled event for automatic retraining
    if ('source' in event && event.source === 'aws.events') {
      await handleScheduledRetraining(event as ScheduledEvent);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('ML model trainer error:', error);
    
    if ('httpMethod' in event) {
      return {
        statusCode: 500,
        headers: getCorsHeaders(),
        body: JSON.stringify({ 
          error: 'Internal server error',
          message: error instanceof Error ? error.message : 'Unknown error'
        }),
      };
    }
    
    throw error; // Re-throw for scheduled events
  }
};

/**
 * Handle scheduled retraining events
 */
async function handleScheduledRetraining(event: ScheduledEvent): Promise<void> {
  console.log('Starting scheduled model retraining');
  
  try {
    // Use the enhanced retraining pipeline
    const config: RetrainingConfig = {
      minimumFeedbackSamples: 100,
      minimumAccuracyImprovement: 0.02, // 2% improvement required
      trainingInstanceType: 'ml.g4dn.xlarge',
      maxTrainingTime: 3600, // 1 hour
      hyperparameters: {
        epochs: '10',
        'learning-rate': '2e-5',
        'batch-size': '16',
      },
      autoDeployThreshold: 0.90, // Auto-deploy if accuracy > 90%
    };

    const job = await retrainingPipeline.triggerRetraining(config);
    console.log(`Started enhanced retraining pipeline: ${job.jobId}`);
  } catch (error) {
    console.error('Scheduled retraining error:', error);
    throw error;
  }
}

/**
 * Handle API Gateway events
 */
async function handleApiGatewayEvent(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const headers = getCorsHeaders();

  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers,
      body: '',
    };
  }

  // Extract user ID from Cognito claims
  const userId = event.requestContext.authorizer?.claims?.sub;
  if (!userId) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Unauthorized: No user ID found' }),
    };
  }

  const method = event.httpMethod;
  const path = event.path;

  if (method === 'POST' && path.includes('/train')) {
    return await handleStartTraining(event.body, headers);
  }

  if (method === 'GET' && path.includes('/training-status')) {
    const jobName = event.queryStringParameters?.jobName;
    if (!jobName) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing jobName parameter' }),
      };
    }
    return await handleGetTrainingStatus(jobName, headers);
  }

  if (method === 'POST' && path.includes('/prepare-data')) {
    return await handlePrepareTrainingData(headers);
  }

  if (method === 'POST' && path.includes('/retrain')) {
    return await handleStartRetraining(event.body, headers);
  }

  if (method === 'GET' && path.includes('/data-quality')) {
    return await handleDataQualityAssessment(headers);
  }

  if (method === 'POST' && path.includes('/deploy')) {
    return await handleModelDeployment(event.body, headers);
  }

  if (method === 'GET' && path.includes('/endpoints')) {
    return await handleListEndpoints(headers);
  }

  return {
    statusCode: 405,
    headers,
    body: JSON.stringify({ error: 'Method not allowed' }),
  };
}

/**
 * Handle start training request
 */
async function handleStartTraining(
  body: string | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const config = body ? JSON.parse(body) : {};
    const jobName = config.jobName || `outlook-classifier-${Date.now()}`;
    
    const trainingJob = await startModelTraining(jobName, false, config);

    const response: ApiResponse<any> = {
      success: true,
      data: trainingJob,
      message: 'Training job started successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Start training error:', error);
    throw error;
  }
}

/**
 * Handle get training status request
 */
async function handleGetTrainingStatus(
  jobName: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const status = await getTrainingJobStatus(jobName);

    const response: ApiResponse<any> = {
      success: true,
      data: status,
      message: 'Training status retrieved successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get training status error:', error);
    throw error;
  }
}

/**
 * Handle prepare training data request
 */
async function handlePrepareTrainingData(
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const dataStats = await prepareTrainingData();

    const response: ApiResponse<any> = {
      success: true,
      data: dataStats,
      message: 'Training data prepared successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Prepare training data error:', error);
    throw error;
  }
}

/**
 * Start SageMaker training job
 */
async function startModelTraining(
  jobName: string, 
  isRetraining: boolean = false,
  config: any = {}
): Promise<any> {
  try {
    // Prepare training data if not already done
    await prepareTrainingData();

    const trainingConfig: TrainingJobConfig = {
      jobName,
      modelName: `${MODEL_REGISTRY_NAME}-${Date.now()}`,
      trainingDataPath: `s3://${TRAINING_DATA_BUCKET}/training/`,
      validationDataPath: `s3://${TRAINING_DATA_BUCKET}/validation/`,
      outputPath: `s3://${TRAINING_DATA_BUCKET}/models/${jobName}/`,
      hyperparameters: {
        epochs: config.epochs || '10',
        'learning-rate': config.learningRate || '0.001',
        'batch-size': config.batchSize || '32',
        'max-seq-length': config.maxSeqLength || '512',
        ...config.hyperparameters
      }
    };

    // Create SageMaker training job
    const command = new CreateTrainingJobCommand({
      TrainingJobName: trainingConfig.jobName,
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
              S3Uri: trainingConfig.trainingDataPath,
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
              S3Uri: trainingConfig.validationDataPath,
              S3DataDistributionType: 'FullyReplicated',
            },
          },
          ContentType: 'application/json',
          CompressionType: 'None',
        },
      ],
      OutputDataConfig: {
        S3OutputPath: trainingConfig.outputPath,
      },
      ResourceConfig: {
        InstanceType: 'ml.g4dn.xlarge',
        InstanceCount: 1,
        VolumeSizeInGB: 30,
      },
      StoppingCondition: {
        MaxRuntimeInSeconds: 3600, // 1 hour max
      },
      HyperParameters: trainingConfig.hyperparameters,
      Tags: [
        {
          Key: 'Project',
          Value: 'outlook-assistant',
        },
        {
          Key: 'Type',
          Value: isRetraining ? 'retraining' : 'initial-training',
        },
      ],
    });

    const result = await sagemakerClient.send(command);
    console.log(`Started training job: ${trainingConfig.jobName}`);

    return {
      trainingJobArn: result.TrainingJobArn,
      trainingJobName: trainingConfig.jobName,
      modelName: trainingConfig.modelName,
      status: 'InProgress',
      startTime: new Date().toISOString(),
    };
  } catch (error) {
    console.error('Start model training error:', error);
    throw error;
  }
}

/**
 * Get training job status
 */
async function getTrainingJobStatus(jobName: string): Promise<any> {
  try {
    const command = new DescribeTrainingJobCommand({
      TrainingJobName: jobName,
    });

    const result = await sagemakerClient.send(command);

    return {
      trainingJobName: result.TrainingJobName,
      trainingJobStatus: result.TrainingJobStatus,
      trainingJobArn: result.TrainingJobArn,
      modelArtifacts: result.ModelArtifacts,
      trainingStartTime: result.TrainingStartTime,
      trainingEndTime: result.TrainingEndTime,
      lastModifiedTime: result.LastModifiedTime,
      failureReason: result.FailureReason,
      finalMetricDataList: result.FinalMetricDataList,
    };
  } catch (error) {
    console.error('Get training job status error:', error);
    throw error;
  }
}

/**
 * Prepare training data from DynamoDB
 */
async function prepareTrainingData(): Promise<any> {
  try {
    console.log('Preparing training data from DynamoDB');

    // Get all classified emails with user feedback
    const trainingData = await getTrainingDataFromDynamoDB();
    
    if (trainingData.length < 50) {
      throw new Error(`Insufficient training data: ${trainingData.length} samples (minimum 50 required)`);
    }

    // Split data into training and validation sets (80/20 split)
    const shuffled = trainingData.sort(() => 0.5 - Math.random());
    const splitIndex = Math.floor(shuffled.length * 0.8);
    const trainingSet = shuffled.slice(0, splitIndex);
    const validationSet = shuffled.slice(splitIndex);

    // Convert to SageMaker format and upload to S3
    await uploadTrainingDataToS3(trainingSet, 'training');
    await uploadTrainingDataToS3(validationSet, 'validation');

    console.log(`Prepared training data: ${trainingSet.length} training, ${validationSet.length} validation`);

    return {
      totalSamples: trainingData.length,
      trainingSamples: trainingSet.length,
      validationSamples: validationSet.length,
      actionableCount: trainingData.filter(d => d.isActionable).length,
      nonActionableCount: trainingData.filter(d => !d.isActionable).length,
    };
  } catch (error) {
    console.error('Prepare training data error:', error);
    throw error;
  }
}

/**
 * Get training data from DynamoDB
 */
async function getTrainingDataFromDynamoDB(): Promise<TrainingData[]> {
  try {
    const trainingData: TrainingData[] = [];

    // Get emails with classifications
    const emailsCommand = new ScanCommand({
      TableName: EMAILS_TABLE,
      FilterExpression: 'attribute_exists(classification) AND attribute_exists(isActionable)',
      ProjectionExpression: 'userId, emailId, subject, bodyText, isActionable, classificationConfidence',
    });

    const emailsResult = await docClient.send(emailsCommand);
    
    if (!emailsResult.Items) {
      return trainingData;
    }

    // Get user feedback data
    const feedbackCommand = new ScanCommand({
      TableName: FEEDBACK_TABLE,
      ProjectionExpression: 'emailId, userId, feedback, feedbackTimestamp',
    });

    const feedbackResult = await docClient.send(feedbackCommand);
    const feedbackMap = new Map<string, any>();
    
    if (feedbackResult.Items) {
      feedbackResult.Items.forEach(item => {
        const key = `${item.userId}:${item.emailId}`;
        feedbackMap.set(key, item);
      });
    }

    // Combine email data with feedback
    for (const email of emailsResult.Items) {
      const key = `${email.userId}:${email.emailId}`;
      const feedback = feedbackMap.get(key);

      // Use user feedback if available, otherwise use original classification
      let isActionable = email.isActionable;
      if (feedback) {
        // If user provided feedback, use their correction
        isActionable = feedback.feedback === 'actionable';
      }

      trainingData.push({
        emailId: email.emailId,
        userId: email.userId,
        subject: email.subject || '',
        bodyText: email.bodyText || '',
        isActionable,
        confidence: email.classificationConfidence || 0.5,
        userFeedback: feedback?.feedback,
        feedbackTimestamp: feedback?.feedbackTimestamp,
      });
    }

    return trainingData;
  } catch (error) {
    console.error('Get training data from DynamoDB error:', error);
    throw error;
  }
}

/**
 * Upload training data to S3 in SageMaker format
 */
async function uploadTrainingDataToS3(data: TrainingData[], dataType: 'training' | 'validation'): Promise<void> {
  try {
    // Convert to JSONL format for SageMaker
    const jsonlData = data.map(item => {
      return JSON.stringify({
        text: `${item.subject} ${item.bodyText}`.trim(),
        label: item.isActionable ? 1 : 0,
        confidence: item.confidence,
      });
    }).join('\n');

    const key = `${dataType}/data.jsonl`;
    
    const command = new PutObjectCommand({
      Bucket: TRAINING_DATA_BUCKET,
      Key: key,
      Body: jsonlData,
      ContentType: 'application/json',
    });

    await s3Client.send(command);
    console.log(`Uploaded ${dataType} data to S3: ${data.length} samples`);
  } catch (error) {
    console.error(`Upload ${dataType} data to S3 error:`, error);
    throw error;
  }
}

/**
 * Get count of new feedback data since last training
 */
async function getNewFeedbackCount(): Promise<number> {
  try {
    // Get feedback data from the last 7 days
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    
    const command = new ScanCommand({
      TableName: FEEDBACK_TABLE,
      FilterExpression: 'feedbackTimestamp > :timestamp',
      ExpressionAttributeValues: {
        ':timestamp': sevenDaysAgo,
      },
      Select: 'COUNT',
    });

    const result = await docClient.send(command);
    return result.Count || 0;
  } catch (error) {
    console.error('Get new feedback count error:', error);
    return 0;
  }
}

/**
 * Handle start retraining request
 */
async function handleStartRetraining(
  body: string | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const config = body ? JSON.parse(body) : {};
    
    const retrainingConfig: RetrainingConfig = {
      minimumFeedbackSamples: config.minimumFeedbackSamples || 100,
      minimumAccuracyImprovement: config.minimumAccuracyImprovement || 0.02,
      trainingInstanceType: config.trainingInstanceType || 'ml.g4dn.xlarge',
      maxTrainingTime: config.maxTrainingTime || 3600,
      hyperparameters: config.hyperparameters || {
        epochs: '10',
        'learning-rate': '2e-5',
        'batch-size': '16',
      },
      autoDeployThreshold: config.autoDeployThreshold || 0.90,
    };

    const job = await retrainingPipeline.triggerRetraining(retrainingConfig);

    const response: ApiResponse<any> = {
      success: true,
      data: job,
      message: 'Retraining pipeline started successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Start retraining error:', error);
    throw error;
  }
}

/**
 * Handle data quality assessment request
 */
async function handleDataQualityAssessment(
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const report = await retrainingPipeline.assessDataQuality();

    const response: ApiResponse<any> = {
      success: true,
      data: report,
      message: 'Data quality assessment completed',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Data quality assessment error:', error);
    throw error;
  }
}

/**
 * Handle model deployment request
 */
async function handleModelDeployment(
  body: string | null,
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    if (!body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Request body is required' }),
      };
    }

    const deploymentConfig = JSON.parse(body);
    
    if (!deploymentConfig.modelName || !deploymentConfig.modelArtifactUrl || !deploymentConfig.endpointName) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ 
          error: 'modelName, modelArtifactUrl, and endpointName are required' 
        }),
      };
    }

    const endpointInfo = await deploymentService.deployModel({
      modelName: deploymentConfig.modelName,
      modelArtifactUrl: deploymentConfig.modelArtifactUrl,
      endpointName: deploymentConfig.endpointName,
      instanceType: deploymentConfig.instanceType || 'ml.t2.medium',
      instanceCount: deploymentConfig.instanceCount || 1,
    });

    const response: ApiResponse<any> = {
      success: true,
      data: endpointInfo,
      message: 'Model deployed successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Model deployment error:', error);
    throw error;
  }
}

/**
 * Handle list endpoints request
 */
async function handleListEndpoints(
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const endpoints = await deploymentService.listEndpoints();

    const response: ApiResponse<any> = {
      success: true,
      data: endpoints,
      message: 'Endpoints retrieved successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('List endpoints error:', error);
    throw error;
  }
}

/**
 * Get CORS headers
 */
function getCorsHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  };
}