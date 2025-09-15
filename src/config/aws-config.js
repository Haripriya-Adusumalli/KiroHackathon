"use strict";
// AWS Configuration for Outlook Assistant
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaultAWSConfig = void 0;
exports.validateAWSConfig = validateAWSConfig;
// Default configuration - these will be replaced with actual values after deployment
exports.defaultAWSConfig = {
    region: process.env.AWS_REGION || 'us-east-1',
    userPoolId: process.env.REACT_APP_USER_POOL_ID || '',
    userPoolClientId: process.env.REACT_APP_USER_POOL_CLIENT_ID || '',
    identityPoolId: process.env.REACT_APP_IDENTITY_POOL_ID || '',
    apiGatewayUrl: process.env.REACT_APP_API_GATEWAY_URL || '',
    s3BucketName: process.env.REACT_APP_S3_BUCKET_NAME || '',
    cloudFrontDomainName: process.env.REACT_APP_CLOUDFRONT_DOMAIN || '',
    usersTableName: process.env.REACT_APP_USERS_TABLE_NAME || 'outlook-assistant-users',
    emailsTableName: process.env.REACT_APP_EMAILS_TABLE_NAME || 'outlook-assistant-emails',
};
// Validate configuration
function validateAWSConfig(config) {
    var requiredFields = [
        'region',
        'userPoolId',
        'userPoolClientId',
        'identityPoolId',
        'apiGatewayUrl',
    ];
    for (var _i = 0, requiredFields_1 = requiredFields; _i < requiredFields_1.length; _i++) {
        var field = requiredFields_1[_i];
        if (!config[field]) {
            console.error("Missing required AWS configuration: ".concat(field));
            return false;
        }
    }
    return true;
}
