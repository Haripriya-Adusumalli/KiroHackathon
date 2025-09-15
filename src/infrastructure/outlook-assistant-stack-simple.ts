import { Stack, StackProps, RemovalPolicy, Duration } from 'aws-cdk-lib';
import { Function, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Table, AttributeType, BillingMode, TableEncryption } from 'aws-cdk-lib/aws-dynamodb';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export class OutlookAssistantStackSimple extends Stack {
    constructor(scope: Construct, id: string, props?: StackProps) {
        super(scope, id, props);

        // DynamoDB Tables
        const usersTable = new Table(this, 'UsersTable', {
            tableName: 'outlook-assistant-users',
            partitionKey: { name: 'userId', type: AttributeType.STRING },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
        });

        const emailsTable = new Table(this, 'EmailsTable', {
            tableName: 'outlook-assistant-emails',
            partitionKey: { name: 'userId', type: AttributeType.STRING },
            sortKey: { name: 'emailId', type: AttributeType.STRING },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
        });

        // S3 Bucket for attachments
        const attachmentsBucket = new Bucket(this, 'AttachmentsBucket', {
            bucketName: `outlook-assistant-attachments-${this.account}`,
            publicReadAccess: false,
            blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
            removalPolicy: RemovalPolicy.DESTROY,
            autoDeleteObjects: true,
            encryption: BucketEncryption.S3_MANAGED,
        });

        // Secrets Manager for Microsoft OAuth
        const microsoftOAuthSecret = new Secret(this, 'MicrosoftOAuthSecret', {
            secretName: 'outlook-assistant/microsoft-oauth',
            description: 'Microsoft OAuth credentials for Outlook integration',
        });

        // Lambda Functions
        const userManagementFunction = new Function(this, 'UserManagementFunction', {
            functionName: 'outlook-assistant-user-management',
            runtime: Runtime.NODEJS_18_X,
            handler: 'user-management.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            environment: {
                USERS_TABLE_NAME: usersTable.tableName,
                MICROSOFT_OAUTH_SECRET_NAME: microsoftOAuthSecret.secretName,
                REGION: this.region,
            },
        });

        const emailProcessorFunction = new Function(this, 'EmailProcessorFunction', {
            functionName: 'outlook-assistant-email-processor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'email-processor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(60),
            memorySize: 512,
            environment: {
                USERS_TABLE_NAME: usersTable.tableName,
                EMAILS_TABLE_NAME: emailsTable.tableName,
                MICROSOFT_OAUTH_SECRET_NAME: microsoftOAuthSecret.secretName,
                ATTACHMENTS_BUCKET_NAME: attachmentsBucket.bucketName,
                REGION: this.region,
            },
        });

        const emailClassifierFunction = new Function(this, 'EmailClassifierFunction', {
            functionName: 'outlook-assistant-email-classifier',
            runtime: Runtime.NODEJS_18_X,
            handler: 'email-classifier.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const emailSummarizerFunction = new Function(this, 'EmailSummarizerFunction', {
            functionName: 'outlook-assistant-email-summarizer',
            runtime: Runtime.NODEJS_18_X,
            handler: 'email-summarizer.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(60),
            memorySize: 512,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const attachmentProcessorFunction = new Function(this, 'AttachmentProcessorFunction', {
            functionName: 'outlook-assistant-attachment-processor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'attachment-processor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(120),
            memorySize: 1024,
            environment: {
                ATTACHMENTS_BUCKET_NAME: attachmentsBucket.bucketName,
                REGION: this.region,
            },
        });

        const deadlineExtractorFunction = new Function(this, 'DeadlineExtractorFunction', {
            functionName: 'outlook-assistant-deadline-extractor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'deadline-extractor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const deadlineReminderFunction = new Function(this, 'DeadlineReminderFunction', {
            functionName: 'outlook-assistant-deadline-reminder',
            runtime: Runtime.NODEJS_18_X,
            handler: 'deadline-reminder.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const followUpDetectorFunction = new Function(this, 'FollowUpDetectorFunction', {
            functionName: 'outlook-assistant-follow-up-detector',
            runtime: Runtime.NODEJS_18_X,
            handler: 'follow-up-detector.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const followUpReminderFunction = new Function(this, 'FollowUpReminderFunction', {
            functionName: 'outlook-assistant-follow-up-reminder',
            runtime: Runtime.NODEJS_18_X,
            handler: 'follow-up-reminder.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const followupSuggestionGeneratorFunction = new Function(this, 'FollowupSuggestionGeneratorFunction', {
            functionName: 'outlook-assistant-followup-suggestion-generator',
            runtime: Runtime.NODEJS_18_X,
            handler: 'followup-suggestion-generator.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const externalResponseMonitorFunction = new Function(this, 'ExternalResponseMonitorFunction', {
            functionName: 'outlook-assistant-external-response-monitor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'external-response-monitor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: emailsTable.tableName,
                REGION: this.region,
            },
        });

        const notificationServiceFunction = new Function(this, 'NotificationServiceFunction', {
            functionName: 'outlook-assistant-notification-service',
            runtime: Runtime.NODEJS_18_X,
            handler: 'notification-service.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                USERS_TABLE_NAME: usersTable.tableName,
                REGION: this.region,
            },
        });

        // Grant permissions
        usersTable.grantReadWriteData(userManagementFunction);
        microsoftOAuthSecret.grantRead(userManagementFunction);
        
        usersTable.grantReadWriteData(emailProcessorFunction);
        emailsTable.grantReadWriteData(emailProcessorFunction);
        microsoftOAuthSecret.grantRead(emailProcessorFunction);
        attachmentsBucket.grantReadWrite(emailProcessorFunction);
        
        emailsTable.grantReadWriteData(emailClassifierFunction);
        emailsTable.grantReadWriteData(emailSummarizerFunction);
        attachmentsBucket.grantReadWrite(attachmentProcessorFunction);
        emailsTable.grantReadWriteData(deadlineExtractorFunction);
        emailsTable.grantReadWriteData(deadlineReminderFunction);
        emailsTable.grantReadWriteData(followUpDetectorFunction);
        emailsTable.grantReadWriteData(followUpReminderFunction);
        emailsTable.grantReadWriteData(followupSuggestionGeneratorFunction);
        emailsTable.grantReadWriteData(externalResponseMonitorFunction);
        usersTable.grantReadWriteData(notificationServiceFunction);
    }
}
