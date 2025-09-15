const { Stack, RemovalPolicy, CfnOutput } = require('aws-cdk-lib');
const { Bucket, BlockPublicAccess } = require('aws-cdk-lib/aws-s3');
const { Distribution, OriginAccessIdentity, ViewerProtocolPolicy, AllowedMethods, CachedMethods, PriceClass } = require('aws-cdk-lib/aws-cloudfront');
const { S3Origin } = require('aws-cdk-lib/aws-cloudfront-origins');
const { RestApi, Cors, CognitoUserPoolsAuthorizer, AuthorizationType } = require('aws-cdk-lib/aws-apigateway');
const { Table, AttributeType, BillingMode, TableEncryption } = require('aws-cdk-lib/aws-dynamodb');
const { UserPool, UserPoolClient, AccountRecovery, OAuthScope, CfnIdentityPool, CfnIdentityPoolRoleAttachment } = require('aws-cdk-lib/aws-cognito');
const { Role, FederatedPrincipal } = require('aws-cdk-lib/aws-iam');

class OutlookAssistantStack extends Stack {
  constructor(scope, id, props) {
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

    // API Gateway resource structure
    const apiV1 = this.api.root.addResource('api').addResource('v1');
    
    // Emails endpoint
    const emailsResource = apiV1.addResource('emails');
    emailsResource.addMethod('GET', undefined, {
      authorizer,
      authorizationType: AuthorizationType.COGNITO,
    });
    emailsResource.addMethod('POST', undefined, {
      authorizer,
      authorizationType: AuthorizationType.COGNITO,
    });

    // Users endpoint
    const usersResource = apiV1.addResource('users');
    usersResource.addMethod('GET', undefined, {
      authorizer,
      authorizationType: AuthorizationType.COGNITO,
    });
    usersResource.addMethod('PUT', undefined, {
      authorizer,
      authorizationType: AuthorizationType.COGNITO,
    });

    // Grant authenticated users access to DynamoDB tables
    this.usersTable.grantReadWriteData(authenticatedRole);
    this.emailsTable.grantReadWriteData(authenticatedRole);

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
  }
}

module.exports = { OutlookAssistantStack };