# Authentication Setup Guide

This guide walks you through setting up authentication for the Outlook Assistant application.

## Overview

The authentication system uses:
- **AWS Cognito** for user management and authentication
- **Microsoft OAuth 2.0** for Outlook/Office 365 integration
- **AWS Secrets Manager** for secure credential storage

## Prerequisites

1. AWS account with appropriate permissions
2. Microsoft Azure account with admin access
3. CDK stack deployed successfully

## Step 1: Microsoft App Registration

### 1.1 Create App Registration

1. Go to [Azure Portal](https://portal.azure.com/)
2. Navigate to **Azure Active Directory** > **App registrations**
3. Click **New registration**
4. Fill in the details:
   - **Name**: `Outlook Assistant`
   - **Supported account types**: `Accounts in this organizational directory only`
   - **Redirect URI**: Leave blank for now (we'll add this later)

### 1.2 Configure API Permissions

1. In your app registration, go to **API permissions**
2. Click **Add a permission**
3. Select **Microsoft Graph**
4. Choose **Delegated permissions**
5. Add the following permissions:
   - `Mail.Read` - Read user mail
   - `Calendars.ReadWrite` - Read and write user calendars
   - `User.Read` - Sign in and read user profile
6. Click **Grant admin consent** for your organization

### 1.3 Create Client Secret

1. Go to **Certificates & secrets**
2. Click **New client secret**
3. Add a description: `Outlook Assistant Secret`
4. Set expiration (recommended: 24 months)
5. Click **Add**
6. **Important**: Copy the secret value immediately (you won't be able to see it again)

### 1.4 Note Required Values

Copy these values from your app registration:
- **Application (client) ID** - from the Overview page
- **Directory (tenant) ID** - from the Overview page  
- **Client secret** - from the previous step

## Step 2: Configure Redirect URIs

After deploying your CDK stack, you'll have a CloudFront distribution URL. Add redirect URIs:

1. In your app registration, go to **Authentication**
2. Click **Add a platform** > **Web**
3. Add these redirect URIs:
   - `https://your-cloudfront-domain.cloudfront.net/callback`
   - `http://localhost:3000/callback` (for development)
4. Under **Implicit grant and hybrid flows**, check:
   - ✅ **ID tokens**
5. Click **Configure**

## Step 3: Store Credentials in AWS Secrets Manager

Use the provided script to securely store your Microsoft OAuth credentials:

```bash
# Set environment variables
export MICROSOFT_CLIENT_ID="your-client-id-here"
export MICROSOFT_CLIENT_SECRET="your-client-secret-here"  
export MICROSOFT_TENANT_ID="your-tenant-id-here"
export AWS_REGION="us-east-1"  # or your preferred region

# Run the setup script
node scripts/setup-microsoft-oauth.js
```

## Step 4: Update Cognito Configuration

The CDK stack automatically configures Cognito with Microsoft as an identity provider. After updating the secret, you may need to redeploy:

```bash
npm run deploy
```

## Step 5: Test Authentication

1. Deploy your frontend application
2. Navigate to the login page
3. Try signing in with Microsoft
4. Verify that you can access Outlook emails

## Troubleshooting

### Common Issues

**Error: "AADSTS50011: The reply URL specified in the request does not match the reply URLs configured for the application"**
- Solution: Ensure redirect URIs in Azure match your CloudFront domain exactly

**Error: "AADSTS65001: The user or administrator has not consented to use the application"**
- Solution: Grant admin consent for the required permissions in Azure

**Error: "Access token expired"**
- Solution: The application should automatically refresh tokens, but you may need to re-authenticate

**Error: "Insufficient privileges to complete the operation"**
- Solution: Verify that all required Microsoft Graph permissions are granted and consented

### Debugging Steps

1. Check CloudWatch logs for Lambda function errors
2. Verify Secrets Manager contains correct credentials
3. Test Microsoft Graph API calls directly using tools like Postman
4. Ensure Cognito User Pool has the Microsoft identity provider configured

## Security Considerations

1. **Client Secret Rotation**: Regularly rotate your Microsoft client secret
2. **Permissions**: Only grant minimum required permissions
3. **Token Storage**: Access tokens are stored securely in DynamoDB with encryption
4. **HTTPS Only**: Always use HTTPS in production
5. **CORS Configuration**: Restrict CORS to your specific domains

## Development vs Production

### Development
- Use `http://localhost:3000/callback` for redirect URI
- Test with a development Microsoft tenant if possible
- Use AWS development/staging environment

### Production  
- Use HTTPS CloudFront domain for redirect URI
- Implement proper monitoring and alerting
- Use production AWS account with appropriate security policies
- Consider using Azure AD B2C for multi-tenant scenarios

## API Endpoints

After setup, these authentication endpoints will be available:

- `POST /api/v1/users` - Create user profile
- `GET /api/v1/users` - Get user profile  
- `PUT /api/v1/users` - Update user profile
- `POST /api/v1/users/microsoft-tokens` - Store Microsoft OAuth tokens

## Next Steps

After authentication is working:
1. Implement email processing Lambda functions
2. Set up real-time email monitoring
3. Configure notification systems
4. Add email classification and summarization features