import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { 
  ComprehendClient, 
  DetectSentimentCommand, 
  DetectEntitiesCommand,
  DetectKeyPhrasesCommand,
  DetectSyntaxCommand
} from '@aws-sdk/client-comprehend';
import { 
  EmailData, 
  EmailClassification, 
  EmailItem, 
  ApiResponse,
  EmailProcessorEvent 
} from '../types';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const comprehendClient = new ComprehendClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';

// Classification keywords and patterns
const ACTIONABLE_KEYWORDS = [
  'please respond', 'action required', 'urgent', 'deadline', 'asap', 'immediately',
  'need your', 'waiting for', 'follow up', 'follow-up', 'reply by', 'respond by',
  'approval needed', 'decision needed', 'review required', 'feedback needed',
  'meeting request', 'schedule', 'confirm', 'rsvp', 'accept', 'decline',
  'task assigned', 'deliverable', 'milestone', 'due date', 'submit by',
  'complete by', 'finish by', 'send me', 'provide', 'update me'
];

const NON_ACTIONABLE_KEYWORDS = [
  'newsletter', 'unsubscribe', 'notification', 'automated', 'no-reply',
  'noreply', 'do not reply', 'fyi', 'for your information', 'heads up',
  'announcement', 'update', 'reminder', 'alert', 'report', 'summary'
];

const HIGH_PRIORITY_KEYWORDS = [
  'urgent', 'asap', 'immediately', 'critical', 'emergency', 'high priority',
  'time sensitive', 'deadline today', 'overdue', 'escalation'
];

/**
 * Main Lambda handler for email classification
 */
export const handler = async (
  event: APIGatewayProxyEvent | EventBridgeEvent<string, EmailProcessorEvent>
): Promise<APIGatewayProxyResult | void> => {
  console.log('Email classifier event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is an EventBridge event
    if ('source' in event && event.source === 'outlook-assistant.email-processor') {
      await handleEventBridgeEvent(event as EventBridgeEvent<string, EmailProcessorEvent>);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('Email classifier error:', error);
    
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
    
    throw error; // Re-throw for EventBridge events
  }
};

/**
 * Handle EventBridge events for automated classification
 */
async function handleEventBridgeEvent(event: EventBridgeEvent<string, EmailProcessorEvent>): Promise<void> {
  const { emailId, userId, action } = event.detail;
  
  if (action !== 'classify') {
    console.log(`Ignoring non-classification action: ${action}`);
    return;
  }
  
  console.log(`Classifying email ${emailId} for user ${userId}`);
  
  try {
    await classifyEmailById(userId, emailId);
    console.log(`Successfully classified email ${emailId}`);
  } catch (error) {
    console.error(`Failed to classify email ${emailId}:`, error);
    throw error;
  }
}

/**
 * Handle API Gateway events for manual classification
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
  const pathParameters = event.pathParameters || {};

  if (method === 'POST' && pathParameters.emailId) {
    return await handleClassifyEmail(userId, pathParameters.emailId, headers);
  }

  if (method === 'POST' && event.body) {
    return await handleClassifyEmailContent(userId, event.body, headers);
  }

  return {
    statusCode: 405,
    headers,
    body: JSON.stringify({ error: 'Method not allowed' }),
  };
}

/**
 * Handle email classification by ID
 */
async function handleClassifyEmail(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const classification = await classifyEmailById(userId, emailId);

    const response: ApiResponse<EmailClassification> = {
      success: true,
      data: classification,
      message: 'Email classified successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Classify email error:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Email not found' }),
      };
    }
    
    throw error;
  }
}

/**
 * Handle email classification by content
 */
async function handleClassifyEmailContent(
  userId: string, 
  body: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const emailData: EmailData = JSON.parse(body);
    const classification = await classifyEmailContent(emailData);

    const response: ApiResponse<EmailClassification> = {
      success: true,
      data: classification,
      message: 'Email content classified successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Classify email content error:', error);
    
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
 * Classify email by ID from DynamoDB
 */
async function classifyEmailById(userId: string, emailId: string): Promise<EmailClassification> {
  try {
    // Get email from DynamoDB
    const command = new GetCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
    });

    const result = await docClient.send(command);

    if (!result.Item) {
      throw new Error('Email not found');
    }

    const emailItem = result.Item as EmailItem;
    
    // Convert EmailItem back to EmailData for classification
    const emailData: EmailData = {
      id: emailItem.emailId,
      subject: emailItem.subject,
      body: '', // We'll need to fetch the full body from another source or store it
      sender: emailItem.sender,
      recipients: [], // Not stored in EmailItem, would need to be added
      timestamp: new Date(emailItem.timestamp),
      attachments: [],
    };

    // Classify the email
    const classification = await classifyEmailContent(emailData);

    // Update the email item with classification results
    await updateEmailClassification(userId, emailId, classification);

    return classification;
  } catch (error) {
    console.error(`Classify email ${emailId} error:`, error);
    throw error;
  }
}

/**
 * Core email classification logic using Amazon Comprehend and custom rules
 */
async function classifyEmailContent(emailData: EmailData): Promise<EmailClassification> {
  try {
    console.log(`Classifying email: ${emailData.subject}`);

    // Combine subject and body for analysis
    const textToAnalyze = `${emailData.subject} ${emailData.body}`.trim();
    
    if (!textToAnalyze) {
      return {
        isActionable: false,
        confidence: 0,
        categories: ['empty'],
        suggestedActions: [],
      };
    }

    // Run parallel analysis with Amazon Comprehend
    const [sentimentResult, entitiesResult, keyPhrasesResult] = await Promise.all([
      analyzeSentiment(textToAnalyze),
      analyzeEntities(textToAnalyze),
      analyzeKeyPhrases(textToAnalyze),
    ]);

    // Perform keyword-based classification
    const keywordAnalysis = analyzeKeywords(textToAnalyze);

    // Combine all analysis results
    const classification = combineAnalysisResults(
      emailData,
      sentimentResult,
      entitiesResult,
      keyPhrasesResult,
      keywordAnalysis
    );

    console.log(`Classification result for ${emailData.id}:`, classification);
    return classification;
  } catch (error) {
    console.error('Classify email content error:', error);
    
    // Fallback to keyword-only classification if Comprehend fails
    const fallbackClassification = analyzeKeywords(`${emailData.subject} ${emailData.body}`);
    console.log('Using fallback classification:', fallbackClassification);
    return fallbackClassification;
  }
}

/**
 * Analyze sentiment using Amazon Comprehend
 */
async function analyzeSentiment(text: string) {
  try {
    const command = new DetectSentimentCommand({
      Text: text.substring(0, 5000), // Comprehend has a 5000 character limit
      LanguageCode: 'en',
    });

    const result = await comprehendClient.send(command);
    return result;
  } catch (error) {
    console.error('Sentiment analysis error:', error);
    return null;
  }
}

/**
 * Analyze entities using Amazon Comprehend
 */
async function analyzeEntities(text: string) {
  try {
    const command = new DetectEntitiesCommand({
      Text: text.substring(0, 5000),
      LanguageCode: 'en',
    });

    const result = await comprehendClient.send(command);
    return result;
  } catch (error) {
    console.error('Entity analysis error:', error);
    return null;
  }
}

/**
 * Analyze key phrases using Amazon Comprehend
 */
async function analyzeKeyPhrases(text: string) {
  try {
    const command = new DetectKeyPhrasesCommand({
      Text: text.substring(0, 5000),
      LanguageCode: 'en',
    });

    const result = await comprehendClient.send(command);
    return result;
  } catch (error) {
    console.error('Key phrases analysis error:', error);
    return null;
  }
}

/**
 * Analyze keywords for actionable content
 */
function analyzeKeywords(text: string): EmailClassification {
  const lowerText = text.toLowerCase();
  
  // Count actionable and non-actionable keyword matches
  const actionableMatches = ACTIONABLE_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );
  
  const nonActionableMatches = NON_ACTIONABLE_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );
  
  const highPriorityMatches = HIGH_PRIORITY_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );

  // Determine if email is actionable
  const isActionable = actionableMatches.length > nonActionableMatches.length;
  
  // Calculate confidence based on keyword strength and balance
  const totalMatches = actionableMatches.length + nonActionableMatches.length;
  let confidence: number;
  
  if (totalMatches === 0) {
    confidence = 0.3; // Low confidence for no keyword matches
  } else {
    const strongerMatches = Math.max(actionableMatches.length, nonActionableMatches.length);
    const weakerMatches = Math.min(actionableMatches.length, nonActionableMatches.length);
    
    // Base confidence on the ratio, but reduce if there are conflicting signals
    confidence = strongerMatches / totalMatches;
    
    // Reduce confidence if there are conflicting signals
    if (weakerMatches > 0) {
      confidence = confidence * 0.7; // Reduce confidence when there are mixed signals
    }
    
    // Cap confidence for single weak matches
    if (totalMatches === 1) {
      confidence = Math.min(confidence, 0.6);
    }
  }

  // Determine categories
  const categories: string[] = [];
  if (highPriorityMatches.length > 0) categories.push('high-priority');
  if (actionableMatches.length > 0) categories.push('actionable');
  if (nonActionableMatches.length > 0) categories.push('informational');
  if (lowerText.includes('meeting') || lowerText.includes('calendar')) categories.push('meeting');
  if (lowerText.includes('deadline') || lowerText.includes('due')) categories.push('deadline');

  // Generate suggested actions
  const suggestedActions: string[] = [];
  if (isActionable) {
    if (highPriorityMatches.length > 0) {
      suggestedActions.push('Review immediately - high priority');
    }
    if (lowerText.includes('respond') || lowerText.includes('reply')) {
      suggestedActions.push('Respond to sender');
    }
    if (lowerText.includes('meeting') || lowerText.includes('schedule')) {
      suggestedActions.push('Check calendar and respond');
    }
    if (lowerText.includes('deadline') || lowerText.includes('due')) {
      suggestedActions.push('Add to task list with deadline');
    }
    if (lowerText.includes('review') || lowerText.includes('approval')) {
      suggestedActions.push('Review and provide feedback');
    }
  }

  return {
    isActionable,
    confidence: Math.min(confidence + 0.2, 1.0), // Boost confidence slightly for keyword matches
    categories: categories.length > 0 ? categories : ['general'],
    suggestedActions,
  };
}/**

 * Combine all analysis results into final classification
 */
function combineAnalysisResults(
  emailData: EmailData,
  sentimentResult: any,
  entitiesResult: any,
  keyPhrasesResult: any,
  keywordAnalysis: EmailClassification
): EmailClassification {
  let confidence = keywordAnalysis.confidence;
  let isActionable = keywordAnalysis.isActionable;
  const categories = [...keywordAnalysis.categories];
  const suggestedActions = [...keywordAnalysis.suggestedActions];

  // Enhance with sentiment analysis
  if (sentimentResult?.Sentiment) {
    if (sentimentResult.Sentiment === 'NEGATIVE' && sentimentResult.SentimentScore?.Negative > 0.7) {
      categories.push('urgent');
      if (!suggestedActions.includes('Review immediately - negative sentiment')) {
        suggestedActions.push('Review immediately - negative sentiment');
      }
      confidence = Math.min(confidence + 0.1, 1.0);
    }
    
    if (sentimentResult.Sentiment === 'POSITIVE' && !isActionable) {
      // Positive sentiment might indicate informational content
      confidence = Math.max(confidence - 0.05, 0.1);
    }
  }

  // Enhance with entity analysis
  if (entitiesResult?.Entities) {
    const entities = entitiesResult.Entities;
    
    // Look for date/time entities that might indicate deadlines
    const dateEntities = entities.filter((entity: any) => 
      entity.Type === 'DATE' && entity.Score > 0.8
    );
    
    if (dateEntities.length > 0) {
      categories.push('time-sensitive');
      if (!suggestedActions.includes('Check for deadlines')) {
        suggestedActions.push('Check for deadlines');
      }
      confidence = Math.min(confidence + 0.1, 1.0);
    }

    // Look for person entities that might indicate meeting requests
    const personEntities = entities.filter((entity: any) => 
      entity.Type === 'PERSON' && entity.Score > 0.8
    );
    
    if (personEntities.length > 2) {
      categories.push('meeting');
      if (!suggestedActions.includes('Check for meeting request')) {
        suggestedActions.push('Check for meeting request');
      }
    }

    // Look for organization entities
    const orgEntities = entities.filter((entity: any) => 
      entity.Type === 'ORGANIZATION' && entity.Score > 0.8
    );
    
    if (orgEntities.length > 0) {
      categories.push('business');
    }
  }

  // Enhance with key phrases analysis
  if (keyPhrasesResult?.KeyPhrases) {
    const keyPhrases = keyPhrasesResult.KeyPhrases;
    
    // Look for action-oriented phrases
    const actionPhrases = keyPhrases.filter((phrase: any) => {
      const text = phrase.Text.toLowerCase();
      return text.includes('need to') || 
             text.includes('please') || 
             text.includes('request') ||
             text.includes('action') ||
             text.includes('follow up') ||
             phrase.Score > 0.9;
    });

    if (actionPhrases.length > 0) {
      isActionable = true;
      confidence = Math.min(confidence + 0.15, 1.0);
    }
  }

  // Additional heuristics based on email metadata
  if (emailData.sender.includes('noreply') || emailData.sender.includes('no-reply')) {
    isActionable = false;
    categories.push('automated');
    confidence = Math.max(confidence - 0.2, 0.1);
  }

  // Check for common automated email patterns
  const subject = emailData.subject.toLowerCase();
  if (subject.includes('newsletter') || 
      subject.includes('notification') || 
      subject.includes('alert') ||
      subject.includes('report')) {
    isActionable = false;
    categories.push('informational');
  }

  // Boost confidence for clear actionable indicators
  let hasStrongIndicators = false;
  if (subject.includes('action required') || 
      subject.includes('urgent') || 
      subject.includes('please respond')) {
    isActionable = true;
    confidence = Math.min(confidence + 0.3, 1.0);
    hasStrongIndicators = true;
  }

  // Additional confidence boost is already handled in the keyword analysis

  return {
    isActionable,
    confidence: Math.round(confidence * 100) / 100, // Round to 2 decimal places
    categories: [...new Set(categories)], // Remove duplicates
    suggestedActions: [...new Set(suggestedActions)], // Remove duplicates
  };
}

/**
 * Update email classification in DynamoDB
 */
async function updateEmailClassification(
  userId: string, 
  emailId: string, 
  classification: EmailClassification
): Promise<void> {
  try {
    const command = new UpdateCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
      UpdateExpression: 'SET classification = :classification, isActionable = :isActionable, classificationConfidence = :confidence, categories = :categories, suggestedActions = :suggestedActions, classifiedAt = :classifiedAt',
      ExpressionAttributeValues: {
        ':classification': classification.isActionable ? 'actionable' : 'non-actionable',
        ':isActionable': classification.isActionable,
        ':confidence': classification.confidence,
        ':categories': classification.categories,
        ':suggestedActions': classification.suggestedActions,
        ':classifiedAt': new Date().toISOString(),
      },
    });

    await docClient.send(command);
    console.log(`Updated classification for email ${emailId}`);
  } catch (error) {
    console.error('Update email classification error:', error);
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