import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { 
  SageMakerRuntimeClient, 
  InvokeEndpointCommand 
} from '@aws-sdk/client-sagemaker-runtime';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { EmailData, EmailClassification, ApiResponse } from '../types';
import { ABTestingService } from '../services/ab-testing-service';

// AWS Clients
const sagemakerRuntimeClient = new SageMakerRuntimeClient({ region: process.env.AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);

// Services
const abTestingService = new ABTestingService();

// Environment variables
const ML_ENDPOINT_NAME = process.env.ML_ENDPOINT_NAME || 'outlook-assistant-classifier-endpoint';
const FALLBACK_ENDPOINT_NAME = process.env.FALLBACK_ENDPOINT_NAME;
const AB_TEST_TABLE = process.env.AB_TEST_TABLE_NAME || 'outlook-assistant-ab-tests';
const FEEDBACK_TABLE = process.env.FEEDBACK_TABLE_NAME || 'outlook-assistant-feedback';

interface MLPrediction {
  isActionable: boolean;
  confidence: number;
  modelVersion: string;
  inferenceTime: number;
  categories?: string[];
  suggestedActions?: string[];
}

interface ABTestConfig {
  testId: string;
  modelAEndpoint: string;
  modelBEndpoint: string;
  trafficSplit: number; // Percentage for model A (0-100)
  isActive: boolean;
  startDate: string;
  endDate?: string;
}

/**
 * Main Lambda handler for ML model inference
 */
export const handler = async (
  event: APIGatewayProxyEvent
): Promise<APIGatewayProxyResult> => {
  console.log('ML model inference event:', JSON.stringify(event, null, 2));

  try {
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

    if (method === 'POST' && path.includes('/classify')) {
      return await handleMLClassification(userId, event.body, headers);
    }

    if (method === 'POST' && path.includes('/feedback')) {
      return await handleUserFeedback(userId, event.body, headers);
    }

    if (method === 'GET' && path.includes('/ab-test-status')) {
      return await handleGetABTestStatus(headers);
    }

    if (method === 'POST' && path.includes('/ab-test')) {
      return await handleCreateABTest(event.body, headers);
    }

    if (method === 'GET' && path.includes('/ab-test-results')) {
      const testId = event.queryStringParameters?.testId;
      if (!testId) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Missing testId parameter' }),
        };
      }
      return await handleGetABTestResults(testId, headers);
    }

    if (method === 'POST' && path.includes('/ab-test/deactivate')) {
      return await handleDeactivateABTest(event.body, headers);
    }

    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  } catch (error) {
    console.error('ML model inference error:', error);
    
    return {
      statusCode: 500,
      headers: getCorsHeaders(),
      body: JSON.stringify({ 
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      }),
    };
  }
};

/**
 * Handle ML-based email classification
 */
async function handleMLClassification(
  userId: string,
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

    const emailData: EmailData = JSON.parse(body);
    
    // Get A/B test configuration for this user
    const abTestConfig = await getActiveABTestConfig();
    
    // Perform classification using appropriate model
    const prediction = await classifyWithML(emailData, userId, abTestConfig);

    // Record prediction for A/B testing if active
    if (abTestConfig && abTestConfig.isActive) {
      try {
        await abTestingService.recordPrediction(
          abTestConfig.testId,
          prediction.modelVersion as 'model-a' | 'model-b',
          prediction,
          userId,
          emailData.id
        );
      } catch (error) {
        console.warn('Failed to record A/B test prediction:', error);
      }
    }

    const response: ApiResponse<MLPrediction> = {
      success: true,
      data: prediction,
      message: 'Email classified successfully using ML model',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('ML classification error:', error);
    
    if (error instanceof SyntaxError) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid JSON in request body' }),
      };
    }
    
    throw error;
  }
}

/**
 * Handle user feedback for model improvement
 */
async function handleUserFeedback(
  userId: string,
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

    const feedbackData = JSON.parse(body);
    const { emailId, feedback, originalPrediction, modelVersion } = feedbackData;

    if (!emailId || !feedback) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'emailId and feedback are required' }),
      };
    }

    // Store feedback in DynamoDB
    await storeFeedback(userId, emailId, feedback, originalPrediction, modelVersion);

    // Record feedback for A/B testing if model version indicates A/B test
    if (modelVersion === 'model-a' || modelVersion === 'model-b') {
      try {
        // Get active A/B test to find test ID
        const abTestConfig = await getActiveABTestConfig();
        if (abTestConfig && abTestConfig.isActive) {
          await abTestingService.recordFeedback(
            abTestConfig.testId,
            modelVersion,
            feedback === 'correct' ? 'correct' : 'incorrect',
            userId,
            emailId
          );
        }
      } catch (error) {
        console.warn('Failed to record A/B test feedback:', error);
      }
    }

    const response: ApiResponse<any> = {
      success: true,
      data: { feedbackId: `${userId}:${emailId}` },
      message: 'Feedback stored successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('User feedback error:', error);
    throw error;
  }
}

/**
 * Handle A/B test status request
 */
async function handleGetABTestStatus(
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const abTestConfig = await getActiveABTestConfig();

    const response: ApiResponse<ABTestConfig | null> = {
      success: true,
      data: abTestConfig,
      message: 'A/B test status retrieved successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get A/B test status error:', error);
    throw error;
  }
}

/**
 * Handle create A/B test request
 */
async function handleCreateABTest(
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

    const testConfig: ABTestConfig = JSON.parse(body);
    
    // Validate test configuration
    if (!testConfig.testId || !testConfig.modelAEndpoint || !testConfig.modelBEndpoint) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'testId, modelAEndpoint, and modelBEndpoint are required' }),
      };
    }

    if (testConfig.trafficSplit < 0 || testConfig.trafficSplit > 100) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'trafficSplit must be between 0 and 100' }),
      };
    }

    // Store A/B test configuration
    await storeABTestConfig(testConfig);

    const response: ApiResponse<ABTestConfig> = {
      success: true,
      data: testConfig,
      message: 'A/B test created successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Create A/B test error:', error);
    throw error;
  }
}

/**
 * Classify email using ML model with A/B testing support
 */
async function classifyWithML(
  emailData: EmailData,
  userId: string,
  abTestConfig: ABTestConfig | null
): Promise<MLPrediction> {
  const startTime = Date.now();
  
  try {
    let endpointName = ML_ENDPOINT_NAME;
    let modelVersion = 'production';

    // Determine which model to use based on A/B test configuration
    if (abTestConfig && abTestConfig.isActive) {
      const userHash = hashUserId(userId);
      const useModelA = (userHash % 100) < abTestConfig.trafficSplit;
      
      endpointName = useModelA ? abTestConfig.modelAEndpoint : abTestConfig.modelBEndpoint;
      modelVersion = useModelA ? 'model-a' : 'model-b';
      
      console.log(`A/B test: Using ${modelVersion} for user ${userId}`);
    }

    // Prepare input for SageMaker endpoint
    const inputText = `${emailData.subject} ${emailData.body}`.trim();
    const payload = {
      inputs: inputText,
      parameters: {
        max_length: 512,
        return_all_scores: true,
      },
    };

    // Invoke SageMaker endpoint
    const command = new InvokeEndpointCommand({
      EndpointName: endpointName,
      ContentType: 'application/json',
      Body: JSON.stringify(payload),
    });

    const result = await sagemakerRuntimeClient.send(command);
    
    if (!result.Body) {
      throw new Error('No response body from SageMaker endpoint');
    }

    // Parse the response
    const responseText = new TextDecoder().decode(result.Body);
    const prediction = JSON.parse(responseText);

    // Extract classification results
    const isActionable = prediction.label === 'LABEL_1' || prediction.score > 0.5;
    const confidence = Math.max(prediction.score, 1 - prediction.score);

    // Generate categories and suggested actions based on ML prediction
    const categories = generateCategories(emailData, prediction);
    const suggestedActions = generateSuggestedActions(emailData, isActionable, prediction);

    const inferenceTime = Date.now() - startTime;

    return {
      isActionable,
      confidence: Math.round(confidence * 100) / 100,
      modelVersion,
      inferenceTime,
      categories,
      suggestedActions,
    };
  } catch (error) {
    console.error('ML classification error:', error);
    
    // Fallback to alternative endpoint or rule-based classification
    if (FALLBACK_ENDPOINT_NAME && endpointName !== FALLBACK_ENDPOINT_NAME) {
      console.log('Falling back to alternative endpoint');
      return await classifyWithFallback(emailData, userId);
    }
    
    throw error;
  }
}

/**
 * Fallback classification using alternative endpoint or rule-based approach
 */
async function classifyWithFallback(emailData: EmailData, userId: string): Promise<MLPrediction> {
  const startTime = Date.now();
  
  try {
    if (FALLBACK_ENDPOINT_NAME) {
      // Try fallback ML endpoint
      const payload = {
        inputs: `${emailData.subject} ${emailData.body}`.trim(),
      };

      const command = new InvokeEndpointCommand({
        EndpointName: FALLBACK_ENDPOINT_NAME,
        ContentType: 'application/json',
        Body: JSON.stringify(payload),
      });

      const result = await sagemakerRuntimeClient.send(command);
      
      if (result.Body) {
        const responseText = new TextDecoder().decode(result.Body);
        const prediction = JSON.parse(responseText);
        
        const isActionable = prediction.label === 'LABEL_1' || prediction.score > 0.5;
        const confidence = Math.max(prediction.score, 1 - prediction.score);

        return {
          isActionable,
          confidence: Math.round(confidence * 100) / 100,
          modelVersion: 'fallback',
          inferenceTime: Date.now() - startTime,
          categories: generateCategories(emailData, prediction),
          suggestedActions: generateSuggestedActions(emailData, isActionable, prediction),
        };
      }
    }

    // Ultimate fallback: simple rule-based classification
    const text = `${emailData.subject} ${emailData.body}`.toLowerCase();
    const actionableKeywords = ['please respond', 'action required', 'urgent', 'deadline'];
    const isActionable = actionableKeywords.some(keyword => text.includes(keyword));

    return {
      isActionable,
      confidence: 0.6, // Lower confidence for rule-based fallback
      modelVersion: 'rule-based-fallback',
      inferenceTime: Date.now() - startTime,
      categories: ['general'],
      suggestedActions: isActionable ? ['Review and respond'] : [],
    };
  } catch (error) {
    console.error('Fallback classification error:', error);
    throw error;
  }
}

/**
 * Generate categories based on ML prediction and email content
 */
function generateCategories(emailData: EmailData, prediction: any): string[] {
  const categories: string[] = [];
  const text = `${emailData.subject} ${emailData.body}`.toLowerCase();

  // Add categories based on confidence and content
  if (prediction.score > 0.8) {
    categories.push('high-confidence');
  } else if (prediction.score < 0.6) {
    categories.push('low-confidence');
  }

  // Content-based categories
  if (text.includes('meeting') || text.includes('calendar')) {
    categories.push('meeting');
  }
  if (text.includes('deadline') || text.includes('due')) {
    categories.push('deadline');
  }
  if (text.includes('urgent') || text.includes('asap')) {
    categories.push('urgent');
  }
  if (text.includes('newsletter') || text.includes('notification')) {
    categories.push('informational');
  }

  return categories.length > 0 ? categories : ['general'];
}

/**
 * Generate suggested actions based on classification
 */
function generateSuggestedActions(emailData: EmailData, isActionable: boolean, prediction: any): string[] {
  if (!isActionable) {
    return [];
  }

  const actions: string[] = [];
  const text = `${emailData.subject} ${emailData.body}`.toLowerCase();

  if (text.includes('respond') || text.includes('reply')) {
    actions.push('Respond to sender');
  }
  if (text.includes('meeting') || text.includes('schedule')) {
    actions.push('Check calendar and respond');
  }
  if (text.includes('deadline') || text.includes('due')) {
    actions.push('Add to task list with deadline');
  }
  if (text.includes('review') || text.includes('approval')) {
    actions.push('Review and provide feedback');
  }
  if (prediction.score > 0.9) {
    actions.push('High priority - review immediately');
  }

  return actions.length > 0 ? actions : ['Review and take appropriate action'];
}

/**
 * Store user feedback in DynamoDB
 */
async function storeFeedback(
  userId: string,
  emailId: string,
  feedback: string,
  originalPrediction: any,
  modelVersion: string
): Promise<void> {
  try {
    const command = new PutCommand({
      TableName: FEEDBACK_TABLE,
      Item: {
        userId,
        emailId,
        feedback,
        originalPrediction,
        modelVersion,
        feedbackTimestamp: new Date().toISOString(),
        ttl: Math.floor(Date.now() / 1000) + (365 * 24 * 60 * 60), // 1 year TTL
      },
    });

    await docClient.send(command);
    console.log(`Stored feedback for email ${emailId}`);
  } catch (error) {
    console.error('Store feedback error:', error);
    throw error;
  }
}

/**
 * Get active A/B test configuration
 */
async function getActiveABTestConfig(): Promise<ABTestConfig | null> {
  try {
    const command = new GetCommand({
      TableName: AB_TEST_TABLE,
      Key: { testType: 'classification' },
    });

    const result = await docClient.send(command);
    
    if (!result.Item || !result.Item.isActive) {
      return null;
    }

    // Check if test is still within date range
    const now = new Date().toISOString();
    if (result.Item.endDate && now > result.Item.endDate) {
      return null;
    }

    return result.Item as ABTestConfig;
  } catch (error) {
    console.error('Get A/B test config error:', error);
    return null;
  }
}

/**
 * Store A/B test configuration
 */
async function storeABTestConfig(config: ABTestConfig): Promise<void> {
  try {
    const command = new PutCommand({
      TableName: AB_TEST_TABLE,
      Item: {
        testType: 'classification',
        ...config,
        createdAt: new Date().toISOString(),
      },
    });

    await docClient.send(command);
    console.log(`Stored A/B test config: ${config.testId}`);
  } catch (error) {
    console.error('Store A/B test config error:', error);
    throw error;
  }
}

/**
 * Hash user ID for consistent A/B test assignment
 */
function hashUserId(userId: string): number {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    const char = userId.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return Math.abs(hash);
}

/**
 * Handle A/B test results request
 */
async function handleGetABTestResults(
  testId: string,
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const results = await abTestingService.analyzeABTestResults(testId);

    const response: ApiResponse<any> = {
      success: true,
      data: results,
      message: 'A/B test results retrieved successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get A/B test results error:', error);
    throw error;
  }
}

/**
 * Handle deactivate A/B test request
 */
async function handleDeactivateABTest(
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

    const { testType } = JSON.parse(body);
    
    if (!testType) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'testType is required' }),
      };
    }

    await abTestingService.deactivateABTest(testType);

    const response: ApiResponse<any> = {
      success: true,
      data: { testType },
      message: 'A/B test deactivated successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Deactivate A/B test error:', error);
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