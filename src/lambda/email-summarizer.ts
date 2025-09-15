import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
    BedrockRuntimeClient,
    InvokeModelCommand
} from '@aws-sdk/client-bedrock-runtime';
import {
    EmailData,
    EmailSummary,
    EmailItem,
    ApiResponse,
    EmailProcessorEvent,
    AttachmentProcessingResult
} from '../types';
import { processAttachments } from './attachment-processor';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const bedrockClient = new BedrockRuntimeClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-sonnet-20240229-v1:0';

// Configuration interfaces
interface SummaryConfig {
    maxLength: 'short' | 'medium' | 'long';
    style: 'bullet' | 'paragraph' | 'executive';
    includeActionItems: boolean;
    includeKeyPoints: boolean;
}

interface BedrockRequest {
    anthropic_version: string;
    max_tokens: number;
    messages: Array<{
        role: string;
        content: string;
    }>;
}

interface BedrockResponse {
    content: Array<{
        type: string;
        text: string;
    }>;
    usage: {
        input_tokens: number;
        output_tokens: number;
    };
}

// Default configuration
const DEFAULT_CONFIG: SummaryConfig = {
    maxLength: 'medium',
    style: 'bullet',
    includeActionItems: true,
    includeKeyPoints: true
};

/**
 * Generate comprehensive email summary including attachments
 */
export async function generateEmailSummary(
    emailData: EmailData,
    config: SummaryConfig = DEFAULT_CONFIG,
    userId?: string
): Promise<EmailSummary> {
    try {
        // Process attachments if present and userId is provided
        let attachmentResults: AttachmentProcessingResult[] = [];
        if (emailData.attachments.length > 0 && userId) {
            console.log(`Processing ${emailData.attachments.length} attachments for email ${emailData.id}`);
            attachmentResults = await processAttachments(emailData.attachments, userId, emailData.id);
        }

        // Build prompt including attachment summaries
        const prompt = buildSummaryPrompt(emailData, config, attachmentResults);
        const bedrockResponse = await invokeBedrockModel(prompt, config);
        return parseBedrockResponse(bedrockResponse, emailData.body);
    } catch (error) {
        console.error('Error generating email summary:', error);
        throw new Error(`Failed to generate summary: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Build prompt for Bedrock model based on email content and configuration
 */
function buildSummaryPrompt(
    emailData: EmailData, 
    config: SummaryConfig, 
    attachmentResults: AttachmentProcessingResult[] = []
): string {
    const lengthInstructions = {
        short: 'Keep the summary very concise, maximum 2-3 sentences.',
        medium: 'Provide a balanced summary, 4-6 sentences.',
        long: 'Create a comprehensive summary, 7-10 sentences.'
    };

    const styleInstructions = {
        bullet: 'Format the response using bullet points for easy scanning.',
        paragraph: 'Write in clear, flowing paragraphs.',
        executive: 'Use executive summary style with clear sections and headers.'
    };

    let prompt = `Please analyze the following email and provide a summary according to these specifications:

Email Details:
- Subject: ${emailData.subject}
- From: ${emailData.sender}
- To: ${emailData.recipients.join(', ')}
- Date: ${emailData.timestamp}

Email Content:
${emailData.body}`;

    // Add attachment information if available
    if (attachmentResults.length > 0) {
        prompt += '\n\nAttachments Summary:';
        attachmentResults.forEach((attachment, index) => {
            prompt += `\n\nAttachment ${index + 1}:
- Name: ${attachment.attachmentId}
- Processing Method: ${attachment.processingMethod}
- Word Count: ${attachment.wordCount}
- Summary: ${attachment.summary}`;
            
            if (attachment.keyPoints.length > 0) {
                prompt += `\n- Key Points: ${attachment.keyPoints.join(', ')}`;
            }
            
            if (attachment.actionItems.length > 0) {
                prompt += `\n- Action Items: ${attachment.actionItems.join(', ')}`;
            }
        });
    }

    prompt += `

Summary Requirements:
- Length: ${lengthInstructions[config.maxLength]}
- Style: ${styleInstructions[config.style]}`;

    if (config.includeKeyPoints) {
        prompt += '\n- Extract and list the key points from the email and attachments';
    }

    if (config.includeActionItems) {
        prompt += '\n- Identify any action items or tasks mentioned in the email and attachments';
    }

    if (attachmentResults.length > 0) {
        prompt += '\n- Integrate information from both the email content and attachment summaries';
        prompt += '\n- Highlight important information found in attachments';
    }

    prompt += `

Please provide your response in the following JSON format:
{
  "summary": "Main summary text here including email and attachment content",
  "keyPoints": ["Key point 1", "Key point 2", "Key point 3"],
  "actionItems": ["Action item 1", "Action item 2"]
}

Ensure the response is valid JSON and includes all requested sections.`;

    return prompt;
}

/**
 * Invoke Bedrock model with the constructed prompt
 */
async function invokeBedrockModel(prompt: string, config: SummaryConfig): Promise<BedrockResponse> {
    const maxTokens = {
        short: 500,
        medium: 1000,
        long: 1500
    };

    const request: BedrockRequest = {
        anthropic_version: "bedrock-2023-05-31",
        max_tokens: maxTokens[config.maxLength],
        messages: [
            {
                role: "user",
                content: prompt
            }
        ]
    };

    const command = new InvokeModelCommand({
        modelId: BEDROCK_MODEL_ID,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify(request)
    });

    const response = await bedrockClient.send(command);

    if (!response.body) {
        throw new Error('No response body from Bedrock');
    }

    const responseBody = JSON.parse(new TextDecoder().decode(response.body));
    return responseBody as BedrockResponse;
}

/**
 * Parse Bedrock response and create EmailSummary object
 */
function parseBedrockResponse(bedrockResponse: BedrockResponse, originalBody: string): EmailSummary {
    try {
        const responseText = bedrockResponse.content[0]?.text;
        if (!responseText) {
            throw new Error('No text content in Bedrock response');
        }

        // Try to parse as JSON first
        let parsedResponse;
        try {
            parsedResponse = JSON.parse(responseText);
        } catch {
            // If JSON parsing fails, create a fallback response
            return {
                summary: responseText,
                keyPoints: [],
                actionItems: [],
                wordCount: originalBody.trim() ? originalBody.split(/\s+/).length : 0
            };
        }

        return {
            summary: parsedResponse.summary || responseText,
            keyPoints: Array.isArray(parsedResponse.keyPoints) ? parsedResponse.keyPoints : [],
            actionItems: Array.isArray(parsedResponse.actionItems) ? parsedResponse.actionItems : [],
            wordCount: originalBody.trim() ? originalBody.split(/\s+/).length : 0
        };
    } catch (error) {
        console.error('Error parsing Bedrock response:', error);
        throw new Error('Failed to parse summary response');
    }
}

/**
 * Lambda handler for API Gateway requests
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    return apiHandler(event);
};

export async function apiHandler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
    try {
        const headers = {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
            'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
        };

        if (event.httpMethod === 'OPTIONS') {
            return {
                statusCode: 200,
                headers,
                body: ''
            };
        }

        if (event.httpMethod !== 'POST') {
            return {
                statusCode: 405,
                headers,
                body: JSON.stringify({ error: 'Method not allowed' })
            };
        }

        const body = JSON.parse(event.body || '{}');
        const { emailId, userId, config } = body;

        if (!emailId || !userId) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Missing required parameters: emailId, userId' })
            };
        }

        // Get email from DynamoDB
        const emailItem = await getEmailFromDynamoDB(userId, emailId);
        if (!emailItem) {
            return {
                statusCode: 404,
                headers,
                body: JSON.stringify({ error: 'Email not found' })
            };
        }

        // Convert EmailItem to EmailData
        const emailData: EmailData = {
            id: emailItem.emailId,
            subject: emailItem.subject,
            body: emailItem.summary || '', // Use existing summary or empty string
            sender: emailItem.sender,
            recipients: [], // Not stored in EmailItem, would need to be added
            timestamp: new Date(emailItem.timestamp),
            attachments: [] // Will be populated from email processor
        };

        // Generate summary with attachment processing
        const summaryConfig = config ? { ...DEFAULT_CONFIG, ...config } : DEFAULT_CONFIG;
        const summary = await generateEmailSummary(emailData, summaryConfig, userId);

        // Update email in DynamoDB with summary
        await updateEmailSummary(userId, emailId, summary);

        const response: ApiResponse<EmailSummary> = {
            success: true,
            data: summary
        };

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(response)
        };

    } catch (error) {
        console.error('Error in summarization API handler:', error);

        return {
            statusCode: 500,
            headers: {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
            },
            body: JSON.stringify({
                success: false,
                error: error instanceof Error ? error.message : 'Internal server error'
            })
        };
    }
}

/**
 * Lambda handler for EventBridge events
 */
export async function eventHandler(event: EventBridgeEvent<string, EmailProcessorEvent>): Promise<void> {
    try {
        const { emailId, userId, action } = event.detail;

        if (action !== 'summarize') {
            console.log(`Ignoring event with action: ${action}`);
            return;
        }

        // Get email from DynamoDB
        const emailItem = await getEmailFromDynamoDB(userId, emailId);
        if (!emailItem) {
            console.error(`Email not found: ${emailId} for user: ${userId}`);
            return;
        }

        // Check if email meets summarization threshold (500+ words)
        const wordCount = (emailItem.summary || '').split(/\s+/).length;
        if (wordCount < 500) {
            console.log(`Email ${emailId} below summarization threshold (${wordCount} words)`);
            return;
        }

        // Convert EmailItem to EmailData
        const emailData: EmailData = {
            id: emailItem.emailId,
            subject: emailItem.subject,
            body: emailItem.summary || '',
            sender: emailItem.sender,
            recipients: [],
            timestamp: new Date(emailItem.timestamp),
            attachments: []
        };

        // Generate summary with default configuration and attachment processing
        const summary = await generateEmailSummary(emailData, DEFAULT_CONFIG, userId);

        // Update email in DynamoDB
        await updateEmailSummary(userId, emailId, summary);

        console.log(`Successfully generated summary for email: ${emailId}`);

    } catch (error) {
        console.error('Error in summarization event handler:', error);
        throw error;
    }
}

/**
 * Get email from DynamoDB
 */
async function getEmailFromDynamoDB(userId: string, emailId: string): Promise<EmailItem | null> {
    try {
        const command = new GetCommand({
            TableName: EMAILS_TABLE,
            Key: {
                userId,
                emailId
            }
        });

        const result = await docClient.send(command);
        return result.Item as EmailItem || null;
    } catch (error) {
        console.error('Error getting email from DynamoDB:', error);
        throw error;
    }
}

/**
 * Update email with summary in DynamoDB
 */
async function updateEmailSummary(userId: string, emailId: string, summary: EmailSummary): Promise<void> {
    try {
        const command = new UpdateCommand({
            TableName: EMAILS_TABLE,
            Key: {
                userId,
                emailId
            },
            UpdateExpression: 'SET summary = :summary, keyPoints = :keyPoints, actionItems = :actionItems, wordCount = :wordCount, summarizedAt = :summarizedAt',
            ExpressionAttributeValues: {
                ':summary': summary.summary,
                ':keyPoints': summary.keyPoints,
                ':actionItems': summary.actionItems,
                ':wordCount': summary.wordCount,
                ':summarizedAt': new Date().toISOString()
            }
        });

        await docClient.send(command);
    } catch (error) {
        console.error('Error updating email summary in DynamoDB:', error);
        throw error;
    }
}
// Export for testing
export default {
    generateEmailSummary,
    apiHandler,
    eventHandler,
    handler
};