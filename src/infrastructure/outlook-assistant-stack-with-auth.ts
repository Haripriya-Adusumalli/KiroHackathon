import { Stack, StackProps, RemovalPolicy, Duration, CfnOutput } from 'aws-cdk-lib';
import { Function, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Distribution, OriginAccessIdentity, ViewerProtocolPolicy, AllowedMethods, CachedMethods, PriceClass } from 'aws-cdk-lib/aws-cloudfront';
import { S3Origin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { RestApi, Cors, CognitoUserPoolsAuthorizer, AuthorizationType, LambdaIntegration } from 'aws-cdk-lib/aws-apigateway';
import { Table, AttributeType, BillingMode, TableEncryption } from 'aws-cdk-lib/aws-dynamodb';
import { UserPool, UserPoolClient, AccountRecovery, OAuthScope, CfnIdentityPool, CfnIdentityPoolRoleAttachment } from 'aws-cdk-lib/aws-cognito';
import { Role, FederatedPrincipal, PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export class OutlookAssistantStackWithAuth extends Stack {
    public readonly frontendBucket: Bucket;
    public readonly distribution: Distribution;
    public readonly api: RestApi;
    public readonly userPool: UserPool;
    public readonly userPoolClient: UserPoolClient;
    public readonly usersTable: Table;
    public readonly emailsTable: Table;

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

        // DynamoDB Tables
        this.usersTable = new Table(this, 'UsersTable', {
            tableName: 'outlook-assistant-users',
            partitionKey: { name: 'userId', type: AttributeType.STRING },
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

        this.emailsTable = new Table(this, 'EmailsTable', {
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
            generateSecretString: {
                secretStringTemplate: JSON.stringify({
                    clientId: 'REPLACE_WITH_MICROSOFT_CLIENT_ID',
                    tenantId: 'REPLACE_WITH_MICROSOFT_TENANT_ID',
                }),
                generateStringKey: 'clientSecret',
                excludeCharacters: '"@/\\\'',
            },
        });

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

        // Lambda Functions
        const userManagementFunction = new Function(this, 'UserManagementFunction', {
            functionName: 'outlook-assistant-user-management',
            runtime: Runtime.NODEJS_18_X,
            handler: 'user-management.handler',
            code: Code.fromAsset('src/lambda'),
            timeout: Duration.seconds(30),
            environment: {
                USERS_TABLE_NAME: this.usersTable.tableName,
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
                USERS_TABLE_NAME: this.usersTable.tableName,
                EMAILS_TABLE_NAME: this.emailsTable.tableName,
                MICROSOFT_OAUTH_SECRET_NAME: microsoftOAuthSecret.secretName,
                ATTACHMENTS_BUCKET_NAME: attachmentsBucket.bucketName,
                REGION: this.region,
            },
        });

        // Grant permissions
        this.usersTable.grantReadWriteData(userManagementFunction);
        microsoftOAuthSecret.grantRead(userManagementFunction);
        
        this.usersTable.grantReadWriteData(emailProcessorFunction);
        this.emailsTable.grantReadWriteData(emailProcessorFunction);
        microsoftOAuthSecret.grantRead(emailProcessorFunction);
        attachmentsBucket.grantReadWrite(emailProcessorFunction);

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
            resources: [microsoftOAuthSecret.secretArn],
        }));

        // API Gateway resource structure
        const apiV1 = this.api.root.addResource('api').addResource('v1');

        // Users endpoint
        const usersResource = apiV1.addResource('users');
        const userManagementIntegration = new LambdaIntegration(userManagementFunction);
        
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

        // Emails endpoint
        const emailsResource = apiV1.addResource('emails');
        const emailProcessorIntegration = new LambdaIntegration(emailProcessorFunction);
        
        emailsResource.addMethod('POST', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });
        emailsResource.addMethod('GET', emailProcessorIntegration, {
            authorizer,
            authorizationType: AuthorizationType.COGNITO,
        });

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

        new CfnOutput(this, 'FrontendBucketName', {
            value: this.frontendBucket.bucketName,
            description: 'S3 Frontend Bucket Name',
        });

        new CfnOutput(this, 'UsersTableName', {
            value: this.usersTable.tableName,
            description: 'DynamoDB Users Table Name',
        });

        new CfnOutput(this, 'EmailsTableName', {
            value: this.emailsTable.tableName,
            description: 'DynamoDB Emails Table Name',
        });
    }
}