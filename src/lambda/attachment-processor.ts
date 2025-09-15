import { APIGatewayProxyEvent, APIGatewayProxyResult, S3Event } from 'aws-lambda';
import { 
    TextractClient, 
    DetectDocumentTextCommand,
    AnalyzeDocumentCommand,
    FeatureType
} from '@aws-sdk/client-textract';
import { 
    S3Client, 
    GetObjectCommand, 
    PutObjectCommand,
    HeadObjectCommand 
} from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
    BedrockRuntimeClient,
    InvokeModelCommand
} from '@aws-sdk/client-bedrock-runtime';
import { AttachmentInfo, EmailSummary, ApiResponse } from '../types';

// AWS Clients
const textractClient = new TextractClient({ region: process.env.AWS_REGION });
const s3Client = new S3Client({ region: process.env.AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const bedrockClient = new BedrockRuntimeClient({ region: process.env.AWS_REGION });

// Environment variables
const ATTACHMENTS_BUCKET = process.env.ATTACHMENTS_BUCKET_NAME || 'outlook-assistant-attachments';
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-sonnet-20240229-v1:0';

// Supported document types for Textract
const SUPPORTED_DOCUMENT_TYPES = [
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/tiff',
    'image/tif'
];

// Maximum file size for Textract (10MB for synchronous processing)
const MAX_SYNC_FILE_SIZE = 10 * 1024 * 1024; // 10MB

export interface AttachmentProcessingResult {
    attachmentId: string;
    extractedText: string;
    summary: string;
    keyPoints: string[];
    actionItems: string[];
    confidence: number;
    processingMethod: 'textract' | 'fallback';
    wordCount: number;
}

export interface AttachmentSummary {
    summary: string;
    keyPoints: string[];
    actionItems: string[];
    wordCount: number;
}

/**
 * Process multiple attachments in parallel
 */
export async function processAttachments(
    attachments: AttachmentInfo[],
    userId: string,
    emailId: string
): Promise<AttachmentProcessingResult[]> {
    try {
        // Filter supported document types
        const supportedAttachments = attachments.filter(att => 
            SUPPORTED_DOCUMENT_TYPES.includes(att.contentType.toLowerCase())
        );

        if (supportedAttachments.length === 0) {
            console.log('No supported attachments found for processing');
            return [];
        }

        // Process attachments in parallel with concurrency limit
        const concurrencyLimit = 3;
        const results: AttachmentProcessingResult[] = [];

        for (let i = 0; i < supportedAttachments.length; i += concurrencyLimit) {
            const batch = supportedAttachments.slice(i, i + concurrencyLimit);
            const batchPromises = batch.map(attachment => 
                processAttachment(attachment, userId, emailId)
            );
            
            const batchResults = await Promise.allSettled(batchPromises);
            
            batchResults.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                    results.push(result.value);
                } else {
                    console.error(`Failed to process attachment ${batch[index].id}:`, result.reason);
                }
            });
        }

        return results;
    } catch (error) {
        console.error('Error processing attachments:', error);
        throw new Error(`Failed to process attachments: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Process a single attachment using Textract
 */
export async function processAttachment(
    attachment: AttachmentInfo,
    userId: string,
    emailId: string
): Promise<AttachmentProcessingResult> {
    try {
        console.log(`Processing attachment: ${attachment.name} (${attachment.contentType})`);

        // Check if attachment is already processed
        const s3Key = `${userId}/${emailId}/${attachment.id}`;
        const processedKey = `${s3Key}/processed.json`;

        try {
            const existingResult = await getProcessedAttachment(processedKey);
            if (existingResult) {
                console.log(`Using cached result for attachment: ${attachment.id}`);
                return existingResult;
            }
        } catch (error) {
            // File doesn't exist, continue with processing
        }

        // Download attachment from S3
        const documentBytes = await downloadAttachmentFromS3(s3Key);

        // Extract text using Textract
        const extractedText = await extractTextWithTextract(documentBytes, attachment);

        // Generate summary using Bedrock
        const summary = await generateAttachmentSummary(extractedText, attachment.name);

        const result: AttachmentProcessingResult = {
            attachmentId: attachment.id,
            extractedText,
            summary: summary.summary,
            keyPoints: summary.keyPoints,
            actionItems: summary.actionItems,
            confidence: 0.9, // High confidence for Textract
            processingMethod: 'textract',
            wordCount: summary.wordCount
        };

        // Cache the result in S3
        await saveProcessedAttachment(processedKey, result);

        return result;
    } catch (error) {
        console.error(`Error processing attachment ${attachment.id}:`, error);
        
        // Return fallback result
        return {
            attachmentId: attachment.id,
            extractedText: '',
            summary: `Unable to process attachment: ${attachment.name}`,
            keyPoints: [],
            actionItems: [],
            confidence: 0.0,
            processingMethod: 'fallback',
            wordCount: 0
        };
    }
}

/**
 * Extract text from document using Amazon Textract
 */
async function extractTextWithTextract(
    documentBytes: Uint8Array,
    attachment: AttachmentInfo
): Promise<string> {
    try {
        // Choose processing method based on file size and type
        const useAnalyzeDocument = attachment.size < MAX_SYNC_FILE_SIZE && 
                                 attachment.contentType === 'application/pdf';

        let response;
        
        if (useAnalyzeDocument) {
            // Use AnalyzeDocument for better structure extraction
            const command = new AnalyzeDocumentCommand({
                Document: {
                    Bytes: documentBytes
                },
                FeatureTypes: [FeatureType.TABLES, FeatureType.FORMS]
            });
            response = await textractClient.send(command);
        } else {
            // Use DetectDocumentText for simple text extraction
            const command = new DetectDocumentTextCommand({
                Document: {
                    Bytes: documentBytes
                }
            });
            response = await textractClient.send(command);
        }

        if (!response.Blocks || response.Blocks.length === 0) {
            throw new Error('No text blocks found in document');
        }

        // Extract text from blocks
        const textBlocks = response.Blocks
            .filter(block => block.BlockType === 'LINE')
            .map(block => block.Text || '')
            .filter(text => text.trim().length > 0);

        const extractedText = textBlocks.join('\n');

        if (extractedText.trim().length === 0) {
            throw new Error('No text extracted from document');
        }

        console.log(`Extracted ${extractedText.length} characters from ${attachment.name}`);
        return extractedText;

    } catch (error) {
        console.error('Textract extraction failed:', error);
        throw new Error(`Text extraction failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Generate summary for attachment content using Bedrock
 */
async function generateAttachmentSummary(
    extractedText: string,
    attachmentName: string
): Promise<AttachmentSummary> {
    try {
        const prompt = `Please analyze the following document content and provide a comprehensive summary:

Document Name: ${attachmentName}

Document Content:
${extractedText}

Please provide your response in the following JSON format:
{
  "summary": "Main summary of the document content",
  "keyPoints": ["Key point 1", "Key point 2", "Key point 3"],
  "actionItems": ["Action item 1", "Action item 2"]
}

Focus on:
- Main topics and themes
- Important facts and figures
- Any deadlines or dates mentioned
- Action items or tasks
- Key decisions or recommendations

Ensure the response is valid JSON.`;

        const request = {
            anthropic_version: "bedrock-2023-05-31",
            max_tokens: 1500,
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
        const responseText = responseBody.content[0]?.text;

        if (!responseText) {
            throw new Error('No text content in Bedrock response');
        }

        // Parse JSON response
        let parsedResponse;
        try {
            parsedResponse = JSON.parse(responseText);
        } catch {
            // Fallback if JSON parsing fails
            return {
                summary: responseText,
                keyPoints: [],
                actionItems: [],
                wordCount: extractedText.split(/\s+/).length
            };
        }

        return {
            summary: parsedResponse.summary || responseText,
            keyPoints: Array.isArray(parsedResponse.keyPoints) ? parsedResponse.keyPoints : [],
            actionItems: Array.isArray(parsedResponse.actionItems) ? parsedResponse.actionItems : [],
            wordCount: extractedText.split(/\s+/).length
        };

    } catch (error) {
        console.error('Error generating attachment summary:', error);
        throw new Error(`Failed to generate attachment summary: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Download attachment from S3
 */
async function downloadAttachmentFromS3(s3Key: string): Promise<Uint8Array> {
    try {
        const command = new GetObjectCommand({
            Bucket: ATTACHMENTS_BUCKET,
            Key: s3Key
        });

        const response = await s3Client.send(command);

        if (!response.Body) {
            throw new Error('No body in S3 response');
        }

        const chunks: Uint8Array[] = [];
        const reader = response.Body.transformToWebStream().getReader();

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
        }

        // Combine chunks into single Uint8Array
        const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const result = new Uint8Array(totalLength);
        let offset = 0;

        for (const chunk of chunks) {
            result.set(chunk, offset);
            offset += chunk.length;
        }

        return result;

    } catch (error) {
        console.error('Error downloading attachment from S3:', error);
        throw new Error(`Failed to download attachment: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Get processed attachment result from S3 cache
 */
async function getProcessedAttachment(s3Key: string): Promise<AttachmentProcessingResult | null> {
    try {
        const command = new GetObjectCommand({
            Bucket: ATTACHMENTS_BUCKET,
            Key: s3Key
        });

        const response = await s3Client.send(command);

        if (!response.Body) {
            return null;
        }

        const bodyText = await response.Body.transformToString();
        return JSON.parse(bodyText) as AttachmentProcessingResult;

    } catch (error) {
        // File doesn't exist or other error
        return null;
    }
}

/**
 * Save processed attachment result to S3 cache
 */
async function saveProcessedAttachment(s3Key: string, result: AttachmentProcessingResult): Promise<void> {
    try {
        const command = new PutObjectCommand({
            Bucket: ATTACHMENTS_BUCKET,
            Key: s3Key,
            Body: JSON.stringify(result),
            ContentType: 'application/json'
        });

        await s3Client.send(command);
    } catch (error) {
        console.error('Error saving processed attachment:', error);
        // Don't throw error, caching is optional
    }
}

/**
 * Update email with attachment summaries in DynamoDB
 */
async function updateEmailWithAttachmentSummaries(
    userId: string,
    emailId: string,
    attachmentResults: AttachmentProcessingResult[]
): Promise<void> {
    try {
        const command = new UpdateCommand({
            TableName: EMAILS_TABLE,
            Key: {
                userId,
                emailId
            },
            UpdateExpression: 'SET attachmentSummaries = :summaries, attachmentsProcessedAt = :processedAt',
            ExpressionAttributeValues: {
                ':summaries': attachmentResults,
                ':processedAt': new Date().toISOString()
            }
        });

        await docClient.send(command);
    } catch (error) {
        console.error('Error updating email with attachment summaries:', error);
        throw error;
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
        const { emailId, userId, attachments } = body;

        if (!emailId || !userId || !attachments) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Missing required parameters: emailId, userId, attachments' })
            };
        }

        // Process attachments
        const results = await processAttachments(attachments, userId, emailId);

        // Update email in DynamoDB
        await updateEmailWithAttachmentSummaries(userId, emailId, results);

        const response: ApiResponse<AttachmentProcessingResult[]> = {
            success: true,
            data: results
        };

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(response)
        };

    } catch (error) {
        console.error('Error in attachment processing API handler:', error);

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
 * Lambda handler for S3 events (when attachments are uploaded)
 */
export async function s3EventHandler(event: S3Event): Promise<void> {
    try {
        for (const record of event.Records) {
            const bucket = record.s3.bucket.name;
            const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

            // Parse S3 key to extract userId, emailId, and attachmentId
            // Expected format: userId/emailId/attachmentId
            const keyParts = key.split('/');
            if (keyParts.length !== 3) {
                console.log(`Skipping invalid S3 key format: ${key}`);
                continue;
            }

            const [userId, emailId, attachmentId] = keyParts;

            // Get object metadata to determine content type
            const headCommand = new HeadObjectCommand({
                Bucket: bucket,
                Key: key
            });

            const headResponse = await s3Client.send(headCommand);
            const contentType = headResponse.ContentType || 'application/octet-stream';
            const contentLength = headResponse.ContentLength || 0;

            // Create attachment info
            const attachment: AttachmentInfo = {
                id: attachmentId,
                name: attachmentId, // Use ID as name for now
                contentType,
                size: contentLength
            };

            // Process the attachment
            const result = await processAttachment(attachment, userId, emailId);

            // Update email with attachment summary
            await updateEmailWithAttachmentSummaries(userId, emailId, [result]);

            console.log(`Successfully processed attachment: ${attachmentId} for email: ${emailId}`);
        }

    } catch (error) {
        console.error('Error in S3 event handler:', error);
        throw error;
    }
}

// Export for testing
export default {
    processAttachments,
    processAttachment,
    apiHandler,
    s3EventHandler,
    handler
};