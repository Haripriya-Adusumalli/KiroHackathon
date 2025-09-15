import { Stack, StackProps, RemovalPolicy, CfnOutput, Duration } from 'aws-cdk-lib';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Distribution, OriginAccessIdentity, ViewerProtocolPolicy, AllowedMethods, CachedMethods, PriceClass } from 'aws-cdk-lib/aws-cloudfront';
import { S3Origin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { RestApi, Cors, CognitoUserPoolsAuthorizer, AuthorizationType, LambdaIntegration, RequestValidator, Model, JsonSchemaType, JsonSchemaVersion } from 'aws-cdk-lib/aws-apigateway';
import { Table, AttributeType, BillingMode, TableEncryption } from 'aws-cdk-lib/aws-dynamodb';
import { UserPool, UserPoolClient, AccountRecovery, OAuthScope, CfnIdentityPool, CfnIdentityPoolRoleAttachment, UserPoolIdentityProviderOidc, ProviderAttribute } from 'aws-cdk-lib/aws-cognito';
import { Role, FederatedPrincipal, PolicyStatement, Effect, ServicePrincipal, ManagedPolicy } from 'aws-cdk-lib/aws-iam';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Function, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Construct } from 'constructs';
import { MonitoringIntegration } from './monitoring-integration';

export class OutlookAssistantStack extends Stack {
    public readonly frontendBucket: Bucket;
    public readonly distribution: Distribution;
    public readonly api: RestApi;
    public readonly userPool: UserPool;
    public readonly userPoolClient: UserPoolClient;
    public readonly usersTable: Table;
    public readonly emailsTable: Table;
    public readonly feedbackTable: Table;
    public readonly abTestTable: Table;
    public readonly metricsTable: Table;
    public readonly microsoftOAuthSecret: Secret;
    public readonly userManagementFunction: Function;
    public readonly mlTrainingBucket: Bucket;
    public readonly sagemakerRole: Role;

    constructor(scope: Construct, id: string, props?: StackProps) {
        super(scope, id, props);

        // S3 Bucket for React Frontend Hosting
        this.frontendBucket = new Bucket(this, 'FrontendBucket', {
            bucketName: `outlook-assistant-frontend-${this.account}`,
            websiteIndexDocument: 'index.html',
            websiteErrorDocument: 'error.html',
            publicReadAccess: false,
            blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
            removalPolicy: RemovalPolicy.DESTROY,
            autoDeleteObjects: true,
        });

        // Origin Access Identity for CloudFront
        const originAccessIdentity = new OriginAccessIdentity(this, 'OAI', {
            comment: 'OAI for Outlook Assistant Frontend',
        });

        // Grant CloudFront access to S3 bucket
        this.frontendBucket.grantRead(originAccessIdentity);

        // CloudFront Distribution
        this.distribution = new Distribution(this, 'Distribution', {
            defaultBehavior: {
                origin: new S3Origin(this.frontendBucket, {
                    originAccessIdentity,
                }),
                viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
                cachedMethods: CachedMethods.CACHE_GET_HEAD_OPTIONS,
                compress: true,
            },
            defaultRootObject: 'index.html',
            errorResponses: [
                {
                    httpStatus: 404,
                    responseHttpStatus: 200,
                    responsePagePath: '/index.html',
                },
                {
                    httpStatus: 403,
                    responseHttpStatus: 200,
                    responsePagePath: '/index.html',
                },
            ],
            priceClass: PriceClass.PRICE_CLASS_100,
        });

        // Cognito User Pool for Authentication
        this.userPool = new UserPool(this, 'UserPool', {
            userPoolName: 'outlook-assistant-users',
            selfSignUpEnabled: true,
            signInAliases: {
                email: true,
            },
            autoVerify: {
                email: true,
            },
            standardAttributes: {
                email: {
                    required: true,
                    mutable: true,
                },
                givenName: {
                    required: true,
                    mutable: true,
                },
                familyName: {
                    required: true,
                    mutable: true,
                },
            },
            passwordPolicy: {
                minLength: 8,
                requireLowercase: true,
                requireUppercase: true,
                requireDigits: true,
                requireSymbols: true,
            },
            accountRecovery: AccountRecovery.EMAIL_ONLY,
            removalPolicy: RemovalPolicy.DESTROY,
        });

        // AWS Secrets Manager for Microsoft OAuth credentials
        this.microsoftOAuthSecret = new Secret(this, 'MicrosoftOAuthSecret', {
            secretName: 'outlook-assistant/microsoft-oauth',
            description: 'Microsoft OAuth credentials for Outlook integration',
            generateSecretString: {
                secretStringTemplate: JSON.stringify({
                    clientId: 'REPLACE_WITH_MICROSOFT_CLIENT_ID',
                    tenantId: 'REPLACE_WITH_MICROSOFT_TENANT_ID',
                }),
                generateStringKey: 'clientSecret',
                excludeCharacters: '"@/\\\'',
            },
        });

        // Note: Microsoft OAuth Identity Provider will be configured after deployment
        // when the secret values are properly set up

        // Cognito User Pool Client
        this.userPoolClient = new UserPoolClient(this, 'UserPoolClient', {
            userPool: this.userPool,
            userPoolClientName: 'outlook-assistant-client',
            generateSecret: false,
            authFlows: {
                userSrp: true,
                userPassword: true,
            },
            oAuth: {
                flows: {
                    authorizationCodeGrant: true,
                },
                scopes: [
                    OAuthScope.EMAIL,
                    OAuthScope.OPENID,
                    OAuthScope.PROFILE,
                ],
                callbackUrls: [
                    `https://${this.distribution.distributionDomainName}/callback`,
                    'http://localhost:3000/callback', // For local development
                ],
                logoutUrls: [
                    `https://${this.distribution.distributionDomainName}/logout`,
                    'http://localhost:3000/logout', // For local development
                ],
            },
            // Note: Microsoft identity provider will be added after deployment
        });

        // Identity Pool for AWS resource access
        const identityPool = new CfnIdentityPool(this, 'IdentityPool', {
            identityPoolName: 'outlook-assistant-identity-pool',
            allowUnauthenticatedIdentities: false,
            cognitoIdentityProviders: [
                {
                    clientId: this.userPoolClient.userPoolClientId,
                    providerName: this.userPool.userPoolProviderName,
                },
            ],
        });

        // IAM roles for authenticated users
        const authenticatedRole = new Role(this, 'AuthenticatedRole', {
            assumedBy: new FederatedPrincipal(
                'cognito-identity.amazonaws.com',
                {
                    StringEquals: {
                        'cognito-identity.amazonaws.com:aud': identityPool.ref,
                    },
                    'ForAnyValue:StringLike': {
                        'cognito-identity.amazonaws.com:amr': 'authenticated',
                    },
                },
                'sts:AssumeRoleWithWebIdentity'
            ),
        });

        // Attach identity pool roles
        new CfnIdentityPoolRoleAttachment(this, 'IdentityPoolRoleAttachment', {
            identityPoolId: identityPool.ref,
            roles: {
                authenticated: authenticatedRole.roleArn,
            },
        });

        // DynamoDB Table for Users
        this.usersTable = new Table(this, 'UsersTable', {
            tableName: 'outlook-assistant-users',
            partitionKey: {
                name: 'userId',
                type: AttributeType.STRING,
            },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
        });

        // Add GSI for email lookup
        this.usersTable.addGlobalSecondaryIndex({
            indexName: 'EmailIndex',
            partitionKey: {
                name: 'email',
                type: AttributeType.STRING,
            },
        });

        // DynamoDB Table for Email Metadata
        this.emailsTable = new Table(this, 'EmailsTable', {
            tableName: 'outlook-assistant-emails',
            partitionKey: {
                name: 'userId',
                type: AttributeType.STRING,
            },
            sortKey: {
                name: 'emailId',
                type: AttributeType.STRING,
            },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
        });

        // Add GSI for timestamp-based queries
        this.emailsTable.addGlobalSecondaryIndex({
            indexName: 'TimestampIndex',
            partitionKey: {
                name: 'userId',
                type: AttributeType.STRING,
            },
            sortKey: {
                name: 'timestamp',
                type: AttributeType.STRING,
            },
        });

        // Add GSI for classification-based queries
        this.emailsTable.addGlobalSecondaryIndex({
            indexName: 'ClassificationIndex',
            partitionKey: {
                name: 'userId',
                type: AttributeType.STRING,
            },
            sortKey: {
                name: 'classification',
                type: AttributeType.STRING,
            },
        });

        // DynamoDB Table for User Feedback
        this.feedbackTable = new Table(this, 'FeedbackTable', {
            tableName: 'outlook-assistant-feedback',
            partitionKey: {
                name: 'userId',
                type: AttributeType.STRING,
            },
            sortKey: {
                name: 'emailId',
                type: AttributeType.STRING,
            },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
            timeToLiveAttribute: 'ttl',
        });

        // Add GSI for feedback timestamp queries
        this.feedbackTable.addGlobalSecondaryIndex({
            indexName: 'FeedbackTimestampIndex',
            partitionKey: {
                name: 'feedbackTimestamp',
                type: AttributeType.STRING,
            },
        });

        // DynamoDB Table for A/B Testing Configuration
        this.abTestTable = new Table(this, 'ABTestTable', {
            tableName: 'outlook-assistant-ab-tests',
            partitionKey: {
                name: 'testType',
                type: AttributeType.STRING,
            },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
        });

        // DynamoDB Table for ML Model Metrics
        this.metricsTable = new Table(this, 'MetricsTable', {
            tableName: 'outlook-assistant-metrics',
            partitionKey: {
                name: 'testId',
                type: AttributeType.STRING,
            },
            sortKey: {
                name: 'modelVersion',
                type: AttributeType.STRING,
            },
            billingMode: BillingMode.PAY_PER_REQUEST,
            encryption: TableEncryption.AWS_MANAGED,
            pointInTimeRecovery: true,
            removalPolicy: RemovalPolicy.DESTROY,
            timeToLiveAttribute: 'ttl',
        });

        // S3 Bucket for ML Training Data and Models
        this.mlTrainingBucket = new Bucket(this, 'MLTrainingBucket', {
            bucketName: `outlook-assistant-ml-data-${this.account}`,
            publicReadAccess: false,
            blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
            removalPolicy: RemovalPolicy.DESTROY,
            autoDeleteObjects: true,
            encryption: BucketEncryption.S3_MANAGED,
            versioned: true,
        });

        // IAM Role for SageMaker
        this.sagemakerRole = new Role(this, 'SageMakerRole', {
            assumedBy: new ServicePrincipal('sagemaker.amazonaws.com'),
            managedPolicies: [
                ManagedPolicy.fromAwsManagedPolicyName('AmazonSageMakerFullAccess'),
            ],
        });

        // Grant SageMaker access to ML training bucket
        this.mlTrainingBucket.grantReadWrite(this.sagemakerRole);

        // Grant SageMaker access to CloudWatch for logging
        this.sagemakerRole.addToPolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'logs:CreateLogGroup',
                'logs:CreateLogStream',
                'logs:PutLogEvents',
                'logs:DescribeLogStreams',
            ],
            resources: ['*'],
        }));

        // API Gateway with CORS and Authentication
        this.api = new RestApi(this, 'OutlookAssistantApi', {
            restApiName: 'Outlook Assistant API',
            description: 'API for Outlook Assistant application',
            defaultCorsPreflightOptions: {
                allowOrigins: [
                    `https://${this.distribution.distributionDomainName}`,
                    'http://localhost:3000', // For local development
                ],
                allowMethods: Cors.ALL_METHODS,
                allowHeaders: [
                    'Content-Type',
                    'X-Amz-Date',
                    'Authorization',
                    'X-Api-Key',
                    'X-Amz-Security-Token',
                ],
                allowCredentials: true,
            },
            deployOptions: {
                stageName: 'prod',
                throttlingRateLimit: 100,
                throttlingBurstLimit: 200,
            },
        });

        // Cognito Authorizer for API Gateway
        const authorizer = new CognitoUserPoolsAuthorizer(this, 'ApiAuthorizer', {
            cognitoUserPools: [this.userPool],
            authorizerName: 'OutlookAssistantAuthorizer',
            identitySource: 'method.request.header.Authorization',
        });

        // Request validators for API Gateway
        const requestValidator = new RequestValidator(this, 'RequestValidator', {
            restApi: this.api,
            requestValidatorName: 'OutlookAssistantValidator',
            validateRequestBody: true,
            validateRequestParameters: true,
        });

        // Common request/response models
        const errorModel = new Model(this, 'ErrorModel', {
            restApi: this.api,
            modelName: 'ErrorModel',
            contentType: 'application/json',
            schema: {
                schema: JsonSchemaVersion.DRAFT4,
                type: JsonSchemaType.OBJECT,
                properties: {
                    error: { type: JsonSchemaType.STRING },
                    message: { type: JsonSchemaType.STRING },
                    details: { type: JsonSchemaType.OBJECT },
                    timestamp: { type: JsonSchemaType.STRING, format: 'date-time' },
                },
                required: ['error', 'message'],
            },
        });

        const emailInputModel = new Model(this, 'EmailInputModel', {
            restApi: this.api,
            modelName: 'EmailInputModel',
            contentType: 'application/json',
            schema: {
                schema: JsonSchemaVersion.DRAFT4,
                type: JsonSchemaType.OBJECT,
                properties: {
                    subject: { type: JsonSchemaType.STRING },
                    body: { type: JsonSchemaType.STRING },
                    sender: { type: JsonSchemaType.STRING, format: 'email' },
                    recipients: {
                        type: JsonSchemaType.ARRAY,
                        items: { type: JsonSchemaType.STRING, format: 'email' },
                    },
                    timestamp: { type: JsonSchemaType.STRING, format: 'date-time' },
                },
                required: ['subject', 'body', 'sender', 'timestamp'],
            },
        });

        const classificationInputModel = new Model(this, 'ClassificationInputModel', {
            restApi: this.api,
            modelName: 'ClassificationInputModel',
            contentType: 'application/json',
            schema: {
                schema: JsonSchemaVersion.DRAFT4,
                type: JsonSchemaType.OBJECT,
                properties: {
                    content: { type: JsonSchemaType.STRING },
                    subject: { type: JsonSchemaType.STRING },
                },
                required: ['content'],
            },
        });

        const summarizationInputModel = new Model(this, 'SummarizationInputModel', {
            restApi: this.api,
            modelName: 'SummarizationInputModel',
            contentType: 'application/json',
            schema: {
                schema: JsonSchemaVersion.DRAFT4,
                type: JsonSchemaType.OBJECT,
                properties: {
                    content: { type: JsonSchemaType.STRING },
                    maxLength: { type: JsonSchemaType.INTEGER, minimum: 50, maximum: 500 },
                },
                required: ['content'],
            },
        });

        const notificationInputModel = new Model(this, 'NotificationInputModel', {
            restApi: this.api,
            modelName: 'NotificationInputModel',
            contentType: 'application/json',
            schema: {
                schema: JsonSchemaVersion.DRAFT4,
                type: JsonSchemaType.OBJECT,
                properties: {
                    type: { 
                        type: JsonSchemaType.STRING,
                        enum: ['deadline', 'followup', 'classification', 'summary'],
                    },
                    title: { type: JsonSchemaType.STRING },
                    message: { type: JsonSchemaType.STRING },
                    priority: {
                        type: JsonSchemaType.STRING,
                        enum: ['low', 'medium', 'high', 'urgent'],
                    },
                },
                required: ['type', 'title', 'message'],
            },
        });

        // S3 Bucket for email attachments
        const attachmentsBucket = new Bucket(this, 'AttachmentsBucket', {
            bucketName: `outlook-assistant-attachments-${this.account}`,
            publicReadAccess: false,
            blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
            removalPolicy: RemovalPolicy.DESTROY,
            autoDeleteObjects: true,
            encryption: BucketEncryption.S3_MANAGED,
        });

        // Lambda function for user management
        this.userManagementFunction = new Function(this, 'UserManagementFunction', {
            functionName: 'outlook-assistant-user-management',
            runtime: Runtime.NODEJS_18_X,
            handler: 'user-management.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            environment: {
                USERS_TABLE_NAME: this.usersTable.tableName,
                MICROSOFT_OAUTH_SECRET_NAME: this.microsoftOAuthSecret.secretName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for email processing
        const emailProcessorFunction = new Function(this, 'EmailProcessorFunction', {
            functionName: 'outlook-assistant-email-processor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'email-processor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(60),
            memorySize: 512,
            environment: {
                USERS_TABLE_NAME: this.usersTable.tableName,
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                MICROSOFT_OAUTH_SECRET_NAME: this.microsoftOAuthSecret.secretName,
                ATTACHMENTS_BUCKET_NAME: attachmentsBucket.bucketName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for email classification
        const emailClassifierFunction = new Function(this, 'EmailClassifierFunction', {
            functionName: 'outlook-assistant-email-classifier',
            runtime: Runtime.NODEJS_18_X,
            handler: 'email-classifier.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for email summarization
        const emailSummarizerFunction = new Function(this, 'EmailSummarizerFunction', {
            functionName: 'outlook-assistant-email-summarizer',
            runtime: Runtime.NODEJS_18_X,
            handler: 'email-summarizer.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(60),
            memorySize: 512,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for attachment processing
        const attachmentProcessorFunction = new Function(this, 'AttachmentProcessorFunction', {
            functionName: 'outlook-assistant-attachment-processor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'attachment-processor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(120),
            memorySize: 1024,
            environment: {
                ATTACHMENTS_BUCKET_NAME: attachmentsBucket.bucketName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for deadline extraction
        const deadlineExtractorFunction = new Function(this, 'DeadlineExtractorFunction', {
            functionName: 'outlook-assistant-deadline-extractor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'deadline-extractor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for deadline reminders
        const deadlineReminderFunction = new Function(this, 'DeadlineReminderFunction', {
            functionName: 'outlook-assistant-deadline-reminder',
            runtime: Runtime.NODEJS_18_X,
            handler: 'deadline-reminder.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for follow-up detection
        const followUpDetectorFunction = new Function(this, 'FollowUpDetectorFunction', {
            functionName: 'outlook-assistant-follow-up-detector',
            runtime: Runtime.NODEJS_18_X,
            handler: 'follow-up-detector.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for follow-up reminders
        const followUpReminderFunction = new Function(this, 'FollowUpReminderFunction', {
            functionName: 'outlook-assistant-follow-up-reminder',
            runtime: Runtime.NODEJS_18_X,
            handler: 'follow-up-reminder.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for follow-up suggestion generation
        const followupSuggestionGeneratorFunction = new Function(this, 'FollowupSuggestionGeneratorFunction', {
            functionName: 'outlook-assistant-followup-suggestion-generator',
            runtime: Runtime.NODEJS_18_X,
            handler: 'followup-suggestion-generator.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for external response monitoring
        const externalResponseMonitorFunction = new Function(this, 'ExternalResponseMonitorFunction', {
            functionName: 'outlook-assistant-external-response-monitor',
            runtime: Runtime.NODEJS_18_X,
            handler: 'external-response-monitor.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Lambda function for notification service
        const notificationServiceFunction = new Function(this, 'NotificationServiceFunction', {
            functionName: 'outlook-assistant-notification-service',
            runtime: Runtime.NODEJS_18_X,
            handler: 'notification-service.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 256,
            environment: {
                USERS_TABLE_NAME: this.usersTable.tableName,
                AWS_REGION: this.region,
            },
        });

        // Grant Lambda function permissions
        this.usersTable.grantReadWriteData(this.userManagementFunction);
        this.microsoftOAuthSecret.grantRead(this.userManagementFunction);

        // Grant email processor function permissions
        this.usersTable.grantReadWriteData(emailProcessorFunction);
        this.emailsTable.grantReadWriteData(emailProcessorFunction);
        this.microsoftOAuthSecret.grantRead(emailProcessorFunction);
        attachmentsBucket.grantReadWrite(emailProcessorFunction);

        // Grant email classifier function permissions
        this.emailsTable.grantReadWriteData(emailClassifierFunction);

        // Grant email summarizer function permissions
        this.emailsTable.grantReadWriteData(emailSummarizerFunction);

        // Grant attachment processor function permissions
        attachmentsBucket.grantReadWrite(attachmentProcessorFunction);

        // Grant deadline extractor function permissions
        this.emailsTable.grantReadWriteData(deadlineExtractorFunction);

        // Grant deadline reminder function permissions
        this.emailsTable.grantReadWriteData(deadlineReminderFunction);

        // Grant follow-up detector function permissions
        this.emailsTable.grantReadWriteData(followUpDetectorFunction);

        // Grant follow-up reminder function permissions
        this.emailsTable.grantReadWriteData(followUpReminderFunction);

        // Grant followup suggestion generator function permissions
        this.emailsTable.grantReadWriteData(followupSuggestionGeneratorFunction);

        // Grant external response monitor function permissions
        this.emailsTable.grantReadWriteData(externalResponseMonitorFunction);

        // Grant notification service function permissions
        this.usersTable.grantReadWriteData(notificationServiceFunction);

        // API Gateway resource structure
        const apiV1 = this.api.root.addResource('api').addResource('v1');

        // Emails endpoint
        const emailsResource = apiV1.addResource('emails');

        // Users endpoint
        const usersResource = apiV1.addResource('users');
        const userManagementIntegration = new LambdaIntegration(this.userManagementFunction);
        
        usersResource.addMethod('GET', userManagementIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });
        usersResource.addMethod('POST', userManagementIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });
        usersResource.addMethod('PUT', userManagementIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Microsoft tokens endpoint
        const microsoftTokensResource = usersResource.addResource('microsoft-tokens');
        microsoftTokensResource.addMethod('POST', userManagementIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Grant authenticated users access to DynamoDB tables
        this.usersTable.grantReadWriteData(authenticatedRole);
        this.emailsTable.grantReadWriteData(authenticatedRole);

        // Grant authenticated users access to Secrets Manager for Microsoft OAuth credentials
        authenticatedRole.addToPolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'secretsmanager:GetSecretValue',
                'secretsmanager:DescribeSecret',
            ],
            resources: [this.microsoftOAuthSecret.secretArn],
        }));



        // Add monitoring integration
        const monitoringIntegration = new MonitoringIntegration(this, 'MonitoringIntegration', {
            lambdaFunctions: allLambdaFunctions,
            api: this.api,
            dynamoTables: allDynamoTables,
            distribution: this.distribution,
            alertEmail: 'admin@example.com', // Replace with actual admin email
            enableXRayTracing: true,
            enableDetailedMonitoring: true,
        });

        // Configure API Gateway endpoints with Lambda integrations
        const emailProcessorIntegration = new LambdaIntegration(emailProcessorFunction);
        const emailClassifierIntegration = new LambdaIntegration(emailClassifierFunction);
        const emailSummarizerIntegration = new LambdaIntegration(emailSummarizerFunction);
        const attachmentProcessorIntegration = new LambdaIntegration(attachmentProcessorFunction);
        const deadlineExtractorIntegration = new LambdaIntegration(deadlineExtractorFunction);
        const notificationServiceIntegration = new LambdaIntegration(notificationServiceFunction);

        // Email processing endpoints
        emailsResource.addMethod('POST', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': emailInputModel,
            },
            methodResponses: [
                {
                    statusCode: '200',
                    responseModels: {
                        'application/json': Model.EMPTY_MODEL,
                    },
                },
                {
                    statusCode: '400',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '500',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
            ],
        });

        emailsResource.addMethod('GET', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Classification endpoint
        const classifyResource = emailsResource.addResource('classify');
        classifyResource.addMethod('POST', emailClassifierIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': classificationInputModel,
            },
        });

        // Summarization endpoint
        const summarizeResource = emailsResource.addResource('summarize');
        summarizeResource.addMethod('POST', emailSummarizerIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': summarizationInputModel,
            },
        });

        // Attachment processing endpoint
        const attachmentsResource = emailsResource.addResource('attachments');
        attachmentsResource.addMethod('POST', attachmentProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Deadline extraction endpoint
        const deadlinesResource = emailsResource.addResource('deadlines');
        deadlinesResource.addMethod('POST', deadlineExtractorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Notifications endpoint
        const notificationsResource = apiV1.addResource('notifications');
        notificationsResource.addMethod('POST', notificationServiceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': notificationInputModel,
            },
        });

        // EventBridge rules for scheduled tasks
        const deadlineCheckRule = new Rule(this, 'DeadlineCheckRule', {
            schedule: Schedule.rate(Duration.hours(1)),
            description: 'Check for upcoming deadlines every hour',
        });
        deadlineCheckRule.addTarget(new LambdaFunction(deadlineReminderFunction));

        const followUpCheckRule = new Rule(this, 'FollowUpCheckRule', {
            schedule: Schedule.rate(Duration.hours(2)),
            description: 'Check for follow-up reminders every 2 hours',
        });
        followUpCheckRule.addTarget(new LambdaFunction(followUpReminderFunction));

        // CloudFormation Outputs
        new CfnOutput(this, 'FrontendUrl', {
            value: `https://${this.distribution.distributionDomainName}`,
            description: 'Frontend URL',
        });

        new CfnOutput(this, 'ApiUrl', {
            value: this.api.url,
            description: 'API Gateway URL',
        });

        new CfnOutput(this, 'UserPoolId', {
            value: this.userPool.userPoolId,
            description: 'Cognito User Pool ID',
        });

        new CfnOutput(this, 'UserPoolClientId', {
            value: this.userPoolClient.userPoolClientId,
            description: 'Cognito User Pool Client ID',
        });

        new CfnOutput(this, 'IdentityPoolId', {
            value: identityPool.ref,
            description: 'Cognito Identity Pool ID',
        });

        new CfnOutput(this, 'MonitoringDashboardUrls', {
            value: JSON.stringify(monitoringIntegration.getMonitoringConfig().dashboardUrls),
            description: 'CloudWatch Dashboard URLs',
        });

        new CfnOutput(this, 'XRayServiceMapUrl', {
            value: monitoringIntegration.getMonitoringConfig().xrayServiceMap,
            description: 'X-Ray Service Map URL',
        });his.emailsTable.grantReadWriteData(emailClassifierFunction);
        
        // Grant Comprehend permissions to classifier function
        emailClassifierFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'comprehend:DetectSentiment',
                'comprehend:DetectEntities',
                'comprehend:DetectKeyPhrases',
                'comprehend:DetectSyntax',
            ],
            resources: ['*'],
        }));

        // Grant email summarizer function permissions
        this.emailsTable.grantReadWriteData(emailSummarizerFunction);
        
        // Grant Bedrock permissions to summarizer function
        emailSummarizerFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'bedrock:InvokeModel',
                'bedrock:InvokeModelWithResponseStream',
            ],
            resources: ['*'],
        }));

        // Grant attachment processor function permissions
        attachmentsBucket.grantReadWrite(attachmentProcessorFunction);
        
        // Grant Textract permissions to attachment processor function
        attachmentProcessorFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'textract:DetectDocumentText',
                'textract:AnalyzeDocument',
                'textract:StartDocumentAnalysis',
                'textract:GetDocumentAnalysis',
            ],
            resources: ['*'],
        }));

        // Grant deadline extractor function permissions
        this.emailsTable.grantReadWriteData(deadlineExtractorFunction);
        
        // Grant Comprehend permissions to deadline extractor function
        deadlineExtractorFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'comprehend:DetectEntities',
                'comprehend:DetectKeyPhrases',
            ],
            resources: ['*'],
        }));

        // Grant EventBridge Scheduler permissions to deadline extractor function
        deadlineExtractorFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'scheduler:CreateSchedule',
                'scheduler:UpdateSchedule',
                'scheduler:DeleteSchedule',
                'scheduler:GetSchedule',
            ],
            resources: ['*'],
        }));

        // Grant deadline reminder function permissions
        this.emailsTable.grantReadWriteData(deadlineReminderFunction);
        
        // Grant SNS/SES permissions to deadline reminder function
        deadlineReminderFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'sns:Publish',
                'ses:SendEmail',
                'ses:SendRawEmail',
            ],
            resources: ['*'],
        }));

        // Grant follow-up detector function permissions
        this.emailsTable.grantReadWriteData(followUpDetectorFunction);

        // Grant follow-up reminder function permissions
        this.emailsTable.grantReadWriteData(followUpReminderFunction);
        
        // Grant SNS/SES permissions to follow-up reminder function
        followUpReminderFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'sns:Publish',
                'ses:SendEmail',
                'ses:SendRawEmail',
            ],
            resources: ['*'],
        }));

        // Grant follow-up suggestion generator function permissions
        this.emailsTable.grantReadWriteData(followupSuggestionGeneratorFunction);

        // Grant external response monitor function permissions
        this.emailsTable.grantReadWriteData(externalResponseMonitorFunction);

        // Grant notification service function permissions
        this.usersTable.grantReadWriteData(notificationServiceFunction);
        
        // Grant SNS/SES permissions to notification service function
        notificationServiceFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'sns:Publish',
                'ses:SendEmail',
                'ses:SendRawEmail',
            ],
            resources: ['*'],
        }));

        // Lambda function for ML model training
        const mlModelTrainerFunction = new Function(this, 'MLModelTrainerFunction', {
            functionName: 'outlook-assistant-ml-trainer',
            runtime: Runtime.NODEJS_18_X,
            handler: 'ml-model-trainer.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.minutes(15),
            memorySize: 1024,
            environment: {
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                FEEDBACK_TABLE_NAME: this.feedbackTable.tableName,
                TRAINING_DATA_BUCKET: this.mlTrainingBucket.bucketName,
                SAGEMAKER_ROLE_ARN: this.sagemakerRole.roleArn,
                MODEL_REGISTRY_NAME: 'outlook-assistant-classifier',
                AWS_REGION: this.region,
            },
        });

        // Lambda function for ML model inference
        const mlModelInferenceFunction = new Function(this, 'MLModelInferenceFunction', {
            functionName: 'outlook-assistant-ml-inference',
            runtime: Runtime.NODEJS_18_X,
            handler: 'ml-model-inference.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            memorySize: 512,
            environment: {
                AB_TEST_TABLE_NAME: this.abTestTable.tableName,
                FEEDBACK_TABLE_NAME: this.feedbackTable.tableName,
                METRICS_TABLE_NAME: this.metricsTable.tableName,
                ML_ENDPOINT_NAME: 'outlook-assistant-classifier-endpoint',
                AWS_REGION: this.region,
            },
        });

        // Grant ML trainer function permissions
        this.emailsTable.grantReadData(mlModelTrainerFunction);
        this.feedbackTable.grantReadWriteData(mlModelTrainerFunction);
        this.mlTrainingBucket.grantReadWrite(mlModelTrainerFunction);
        
        // Grant SageMaker permissions to trainer function
        mlModelTrainerFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'sagemaker:CreateTrainingJob',
                'sagemaker:DescribeTrainingJob',
                'sagemaker:CreateModel',
                'sagemaker:CreateEndpointConfig',
                'sagemaker:CreateEndpoint',
                'sagemaker:UpdateEndpoint',
                'sagemaker:DescribeEndpoint',
                'sagemaker:ListTrainingJobs',
                'sagemaker:ListModels',
                'sagemaker:ListEndpoints',
            ],
            resources: ['*'],
        }));

        // Grant PassRole permission for SageMaker
        mlModelTrainerFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: ['iam:PassRole'],
            resources: [this.sagemakerRole.roleArn],
        }));

        // Grant ML inference function permissions
        this.abTestTable.grantReadWriteData(mlModelInferenceFunction);
        this.feedbackTable.grantReadWriteData(mlModelInferenceFunction);
        this.metricsTable.grantReadWriteData(mlModelInferenceFunction);

        // Grant SageMaker Runtime permissions to inference function
        mlModelInferenceFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'sagemaker-runtime:InvokeEndpoint',
            ],
            resources: ['*'],
        }));

        // Grant CloudWatch permissions for metrics
        mlModelInferenceFunction.addToRolePolicy(new PolicyStatement({
            effect: Effect.ALLOW,
            actions: [
                'cloudwatch:PutMetricData',
            ],
            resources: ['*'],
        }));

        // EventBridge rule for scheduled model retraining
        const retrainingRule = new Rule(this, 'ModelRetrainingRule', {
            schedule: Schedule.cron({
                minute: '0',
                hour: '2', // 2 AM UTC
                weekDay: 'SUN', // Every Sunday
            }),
            description: 'Trigger ML model retraining weekly',
        });

        retrainingRule.addTarget(new LambdaFunction(mlModelTrainerFunction));

        // Email processor integration
        const emailProcessorIntegration = new LambdaIntegration(emailProcessorFunction);
        
        // Configure emails endpoints
        emailsResource.addMethod('GET', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestParameters: {
                'method.request.querystring.limit': false,
                'method.request.querystring.offset': false,
                'method.request.querystring.classification': false,
            },
            methodResponses: [
                {
                    statusCode: '200',
                    responseModels: {
                        'application/json': Model.GENERIC_200_MODEL,
                    },
                },
                {
                    statusCode: '401',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '500',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
            ],
        });
        emailsResource.addMethod('POST', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': emailInputModel,
            },
            methodResponses: [
                {
                    statusCode: '201',
                    responseModels: {
                        'application/json': Model.GENERIC_200_MODEL,
                    },
                },
                {
                    statusCode: '400',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '401',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '500',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
            ],
        });

        // Specific email endpoint
        const emailResource = emailsResource.addResource('{emailId}');
        emailResource.addMethod('GET', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });
        emailResource.addMethod('POST', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Email classification endpoints
        const classifyResource = apiV1.addResource('classify');
        const emailClassifierIntegration = new LambdaIntegration(emailClassifierFunction);
        
        // Classify email content directly
        classifyResource.addMethod('POST', emailClassifierIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': classificationInputModel,
            },
            methodResponses: [
                {
                    statusCode: '200',
                    responseModels: {
                        'application/json': Model.GENERIC_200_MODEL,
                    },
                },
                {
                    statusCode: '400',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '401',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '500',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
            ],
        });

        // Classify specific email by ID
        const classifyEmailResource = classifyResource.addResource('{emailId}');
        classifyEmailResource.addMethod('POST', emailClassifierIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // ML model training endpoints
        const mlResource = apiV1.addResource('ml');
        const mlTrainerIntegration = new LambdaIntegration(mlModelTrainerFunction);
        const mlInferenceIntegration = new LambdaIntegration(mlModelInferenceFunction);

        // Training endpoints
        const trainingResource = mlResource.addResource('training');
        trainingResource.addMethod('POST', mlTrainerIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        const trainingStatusResource = trainingResource.addResource('status');
        trainingStatusResource.addMethod('GET', mlTrainerIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        const prepareDataResource = trainingResource.addResource('prepare-data');
        prepareDataResource.addMethod('POST', mlTrainerIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // ML inference endpoints
        const inferenceResource = mlResource.addResource('inference');
        const classifyMLResource = inferenceResource.addResource('classify');
        classifyMLResource.addMethod('POST', mlInferenceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Feedback endpoints
        const feedbackResource = inferenceResource.addResource('feedback');
        feedbackResource.addMethod('POST', mlInferenceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // A/B testing endpoints
        const abTestResource = mlResource.addResource('ab-test');
        abTestResource.addMethod('POST', mlInferenceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        const abTestStatusResource = abTestResource.addResource('status');
        abTestStatusResource.addMethod('GET', mlInferenceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Email summarization endpoints
        const summarizeResource = apiV1.addResource('summarize');
        const emailSummarizerIntegration = new LambdaIntegration(emailSummarizerFunction);
        
        // Summarize email content directly
        summarizeResource.addMethod('POST', emailSummarizerIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': summarizationInputModel,
            },
            methodResponses: [
                {
                    statusCode: '200',
                    responseModels: {
                        'application/json': Model.GENERIC_200_MODEL,
                    },
                },
                {
                    statusCode: '400',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '401',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '500',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
            ],
        });

        // Summarize specific email by ID
        const summarizeEmailResource = summarizeResource.addResource('{emailId}');
        summarizeEmailResource.addMethod('POST', emailSummarizerIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Attachment processing endpoints
        const attachmentsResource = apiV1.addResource('attachments');
        const attachmentProcessorIntegration = new LambdaIntegration(attachmentProcessorFunction);
        
        // Process attachment
        attachmentsResource.addMethod('POST', attachmentProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Get processed attachment
        const attachmentResource = attachmentsResource.addResource('{attachmentId}');
        attachmentResource.addMethod('GET', attachmentProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Deadline tracking endpoints
        const deadlinesResource = apiV1.addResource('deadlines');
        const deadlineExtractorIntegration = new LambdaIntegration(deadlineExtractorFunction);
        const deadlineReminderIntegration = new LambdaIntegration(deadlineReminderFunction);
        
        // Extract deadlines from email
        deadlinesResource.addMethod('POST', deadlineExtractorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Get deadlines for user
        deadlinesResource.addMethod('GET', deadlineExtractorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Deadline reminders endpoints
        const remindersResource = deadlinesResource.addResource('reminders');
        remindersResource.addMethod('POST', deadlineReminderIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        remindersResource.addMethod('GET', deadlineReminderIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Follow-up tracking endpoints
        const followupsResource = apiV1.addResource('followups');
        const followUpDetectorIntegration = new LambdaIntegration(followUpDetectorFunction);
        const followUpReminderIntegration = new LambdaIntegration(followUpReminderFunction);
        const followupSuggestionIntegration = new LambdaIntegration(followupSuggestionGeneratorFunction);
        const externalResponseMonitorIntegration = new LambdaIntegration(externalResponseMonitorFunction);
        
        // Detect follow-ups needed
        followupsResource.addMethod('POST', followUpDetectorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Get follow-ups for user
        followupsResource.addMethod('GET', followUpDetectorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Follow-up reminders endpoints
        const followupRemindersResource = followupsResource.addResource('reminders');
        followupRemindersResource.addMethod('POST', followUpReminderIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        followupRemindersResource.addMethod('GET', followUpReminderIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Follow-up suggestions endpoints
        const suggestionsResource = followupsResource.addResource('suggestions');
        suggestionsResource.addMethod('POST', followupSuggestionIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        suggestionsResource.addMethod('GET', followupSuggestionIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // External response monitoring endpoints
        const externalResponseResource = followupsResource.addResource('external-responses');
        externalResponseResource.addMethod('POST', externalResponseMonitorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        externalResponseResource.addMethod('GET', externalResponseMonitorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Notification endpoints
        const notificationsResource = apiV1.addResource('notifications');
        const notificationServiceIntegration = new LambdaIntegration(notificationServiceFunction);
        
        // Send notification
        notificationsResource.addMethod('POST', notificationServiceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
            requestValidator,
            requestModels: {
                'application/json': notificationInputModel,
            },
            methodResponses: [
                {
                    statusCode: '201',
                    responseModels: {
                        'application/json': Model.GENERIC_200_MODEL,
                    },
                },
                {
                    statusCode: '400',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '401',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
                {
                    statusCode: '500',
                    responseModels: {
                        'application/json': errorModel,
                    },
                },
            ],
        });

        // Get user notifications
        notificationsResource.addMethod('GET', notificationServiceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Notification preferences endpoints
        const preferencesResource = notificationsResource.addResource('preferences');
        preferencesResource.addMethod('GET', notificationServiceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        preferencesResource.addMethod('PUT', notificationServiceIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

        // Output important values
        new CfnOutput(this, 'FrontendBucketName', {
            value: this.frontendBucket.bucketName,
            description: 'S3 Bucket for frontend hosting',
        });

        new CfnOutput(this, 'CloudFrontDistributionId', {
            value: this.distribution.distributionId,
            description: 'CloudFront Distribution ID',
        });

        new CfnOutput(this, 'CloudFrontDomainName', {
            value: this.distribution.distributionDomainName,
            description: 'CloudFront Distribution Domain Name',
        });

        new CfnOutput(this, 'ApiGatewayUrl', {
            value: this.api.url,
            description: 'API Gateway URL',
        });

        new CfnOutput(this, 'UserPoolId', {
            value: this.userPool.userPoolId,
            description: 'Cognito User Pool ID',
        });

        new CfnOutput(this, 'UserPoolClientId', {
            value: this.userPoolClient.userPoolClientId,
            description: 'Cognito User Pool Client ID',
        });

        new CfnOutput(this, 'IdentityPoolId', {
            value: identityPool.ref,
            description: 'Cognito Identity Pool ID',
        });

        new CfnOutput(this, 'UsersTableName', {
            value: this.usersTable.tableName,
            description: 'DynamoDB Users Table Name',
        });

        new CfnOutput(this, 'EmailsTableName', {
            value: this.emailsTable.tableName,
            description: 'DynamoDB Emails Table Name',
        });

        new CfnOutput(this, 'MicrosoftOAuthSecretArn', {
            value: this.microsoftOAuthSecret.secretArn,
            description: 'Microsoft OAuth Secret ARN',
        });

        new CfnOutput(this, 'MicrosoftOAuthSecretName', {
            value: this.microsoftOAuthSecret.secretName,
            description: 'Microsoft OAuth Secret Name',
        });

        new CfnOutput(this, 'AttachmentsBucketName', {
            value: attachmentsBucket.bucketName,
            description: 'S3 Bucket for email attachments',
        });

        new CfnOutput(this, 'FeedbackTableName', {
            value: this.feedbackTable.tableName,
            description: 'DynamoDB Feedback Table Name',
        });

        new CfnOutput(this, 'ABTestTableName', {
            value: this.abTestTable.tableName,
            description: 'DynamoDB A/B Test Table Name',
        });

        new CfnOutput(this, 'MetricsTableName', {
            value: this.metricsTable.tableName,
            description: 'DynamoDB Metrics Table Name',
        });

        new CfnOutput(this, 'MLTrainingBucketName', {
            value: this.mlTrainingBucket.bucketName,
            description: 'S3 Bucket for ML training data and models',
        });

        new CfnOutput(this, 'SageMakerRoleArn', {
            value: this.sagemakerRole.roleArn,
            description: 'SageMaker Execution Role ARN',
        });
    }
}