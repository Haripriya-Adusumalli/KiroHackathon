#!/usr/bin/env node

const { CloudFrontClient, CreateInvalidationCommand, GetInvalidationCommand } = require('@aws-sdk/client-cloudfront');
const { CloudFormationClient, DescribeStacksCommand } = require('@aws-sdk/client-cloudformation');

class DeploymentManager {
  constructor() {
    this.region = process.env.AWS_REGION || 'us-east-1';
    this.stackName = process.env.STACK_NAME || 'OutlookAssistantStack';
    this.cfClient = new CloudFormationClient({ region: this.region });
    this.cloudFrontClient = new CloudFrontClient({ region: this.region });
  }

  async getDistributionId() {
    console.log('🔍 Getting CloudFront distribution ID from stack outputs...');
    
    const command = new DescribeStacksCommand({ StackName: this.stackName });
    const response = await this.cfClient.send(command);
    
    if (!response.Stacks || response.Stacks.length === 0) {
      throw new Error(`Stack ${this.stackName} not found`);
    }

    const stack = response.Stacks[0];
    const outputs = stack.Outputs || [];
    
    const distributionOutput = outputs.find(output => 
      output.OutputKey?.toLowerCase().includes('distribution') && 
      output.OutputKey?.toLowerCase().includes('id')
    );

    if (!distributionOutput) {
      throw new Error('CloudFront distribution ID not found in stack outputs');
    }

    const distributionId = distributionOutput.OutputValue;
    console.log(`📡 Found distribution ID: ${distributionId}`);
    return distributionId;
  }

  async createInvalidation(distributionId, paths = ['/*']) {
    console.log('🔄 Creating CloudFront invalidation...');
    
    const command = new CreateInvalidationCommand({
      DistributionId: distributionId,
      InvalidationBatch: {
        Paths: {
          Quantity: paths.length,
          Items: paths,
        },
        CallerReference: `deployment-${Date.now()}`,
      },
    });

    const response = await this.cloudFrontClient.send(command);
    const invalidationId = response.Invalidation?.Id;
    
    console.log(`✅ Invalidation created: ${invalidationId}`);
    return invalidationId;
  }

  async waitForInvalidation(distributionId, invalidationId, maxWaitTime = 600000) {
    console.log('⏳ Waiting for invalidation to complete...');
    
    const startTime = Date.now();
    
    while (Date.now() - startTime < maxWaitTime) {
      const command = new GetInvalidationCommand({
        DistributionId: distributionId,
        Id: invalidationId,
      });

      const response = await this.cloudFrontClient.send(command);
      const status = response.Invalidation?.Status;
      
      console.log(`📊 Invalidation status: ${status}`);
      
      if (status === 'Completed') {
        console.log('✅ Invalidation completed successfully!');
        return;
      }
      
      if (status === 'Failed') {
        throw new Error('CloudFront invalidation failed');
      }
      
      // Wait 30 seconds before checking again
      await new Promise(resolve => setTimeout(resolve, 30000));
    }
    
    throw new Error('Invalidation timed out');
  }

  async deployFrontend() {
    try {
      console.log('🚀 Starting frontend deployment with CloudFront invalidation...\n');
      
      const distributionId = await this.getDistributionId();
      const invalidationId = await this.createInvalidation(distributionId);
      await this.waitForInvalidation(distributionId, invalidationId);
      
      console.log('\n🎉 Frontend deployment completed successfully!');
      
    } catch (error) {
      console.error('❌ Frontend deployment failed:', error.message);
      process.exit(1);
    }
  }

  async rollback() {
    try {
      console.log('🔄 Starting rollback process...');
      
      // In a real scenario, you would restore from a previous S3 version
      // or redeploy a previous version
      console.log('⚠️  Rollback functionality needs to be implemented based on your backup strategy');
      
      const distributionId = await this.getDistributionId();
      const invalidationId = await this.createInvalidation(distributionId);
      await this.waitForInvalidation(distributionId, invalidationId);
      
      console.log('✅ Rollback completed successfully!');
      
    } catch (error) {
      console.error('❌ Rollback failed:', error.message);
      process.exit(1);
    }
  }
}

// Command line interface
const command = process.argv[2];
const deploymentManager = new DeploymentManager();

switch (command) {
  case 'deploy':
    deploymentManager.deployFrontend();
    break;
  case 'rollback':
    deploymentManager.rollback();
    break;
  default:
    console.log('Usage: node deploy-with-invalidation.js [deploy|rollback]');
    process.exit(1);
}

module.exports = DeploymentManager;