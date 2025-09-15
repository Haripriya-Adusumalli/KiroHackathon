#!/usr/bin/env node

/**
 * Script to set up Microsoft OAuth credentials in AWS Secrets Manager
 * This script should be run after the CDK stack is deployed
 */

const { SecretsManagerClient, UpdateSecretCommand, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');

async function setupMicrosoftOAuth() {
  console.log('Setting up Microsoft OAuth credentials...');

  // Check for required environment variables
  const clientId = process.env.MICROSOFT_CLIENT_ID;
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;
  const tenantId = process.env.MICROSOFT_TENANT_ID;
  const region = process.env.AWS_REGION || 'us-east-1';

  if (!clientId || !clientSecret || !tenantId) {
    console.error('Missing required environment variables:');
    console.error('- MICROSOFT_CLIENT_ID: Your Microsoft App Registration Client ID');
    console.error('- MICROSOFT_CLIENT_SECRET: Your Microsoft App Registration Client Secret');
    console.error('- MICROSOFT_TENANT_ID: Your Microsoft Tenant ID');
    console.error('');
    console.error('To get these values:');
    console.error('1. Go to https://portal.azure.com/');
    console.error('2. Navigate to Azure Active Directory > App registrations');
    console.error('3. Create a new registration or use an existing one');
    console.error('4. Configure the following:');
    console.error('   - Redirect URIs: Add your CloudFront domain + /callback');
    console.error('   - API permissions: Microsoft Graph > Mail.Read, Calendars.ReadWrite');
    console.error('   - Generate a client secret in "Certificates & secrets"');
    console.error('');
    console.error('Example usage:');
    console.error('MICROSOFT_CLIENT_ID=your-client-id \\');
    console.error('MICROSOFT_CLIENT_SECRET=your-client-secret \\');
    console.error('MICROSOFT_TENANT_ID=your-tenant-id \\');
    console.error('node scripts/setup-microsoft-oauth.js');
    process.exit(1);
  }

  const secretsClient = new SecretsManagerClient({ region });
  const secretName = 'outlook-assistant/microsoft-oauth';

  try {
    // First, try to get the existing secret to see if it exists
    try {
      await secretsClient.send(new GetSecretValueCommand({ SecretId: secretName }));
      console.log('Secret already exists, updating...');
    } catch (error) {
      if (error.name === 'ResourceNotFoundException') {
        console.log('Secret does not exist yet. Make sure you have deployed the CDK stack first.');
        process.exit(1);
      }
      throw error;
    }

    // Update the secret with the provided values
    const secretValue = {
      clientId,
      clientSecret,
      tenantId,
    };

    await secretsClient.send(new UpdateSecretCommand({
      SecretId: secretName,
      SecretString: JSON.stringify(secretValue),
    }));

    console.log('✅ Microsoft OAuth credentials updated successfully!');
    console.log('');
    console.log('Next steps:');
    console.log('1. Make sure your Microsoft App Registration has the correct redirect URIs');
    console.log('2. Verify API permissions are granted for Microsoft Graph');
    console.log('3. Test the authentication flow in your application');
    console.log('');
    console.log('Redirect URIs to configure in Azure:');
    console.log('- https://your-cloudfront-domain/callback');
    console.log('- http://localhost:3000/callback (for development)');

  } catch (error) {
    console.error('❌ Failed to update Microsoft OAuth credentials:', error.message);
    process.exit(1);
  }
}

// Run the setup if this script is executed directly
if (require.main === module) {
  setupMicrosoftOAuth().catch(console.error);
}

module.exports = { setupMicrosoftOAuth };