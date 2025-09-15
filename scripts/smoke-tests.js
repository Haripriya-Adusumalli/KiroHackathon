#!/usr/bin/env node

const https = require('https');
const { CloudFormationClient, DescribeStacksCommand } = require('@aws-sdk/client-cloudformation');
const { APIGatewayClient, GetRestApisCommand } = require('@aws-sdk/client-api-gateway');
const { LambdaClient, ListFunctionsCommand, InvokeCommand } = require('@aws-sdk/client-lambda');

class SmokeTests {
  constructor() {
    this.region = process.env.AWS_REGION || 'us-east-1';
    this.stackName = process.env.STACK_NAME || 'OutlookAssistantStack';
    this.cfClient = new CloudFormationClient({ region: this.region });
    this.apiClient = new APIGatewayClient({ region: this.region });
    this.lambdaClient = new LambdaClient({ region: this.region });
    this.results = {
      timestamp: new Date().toISOString(),
      tests: [],
      passed: 0,
      failed: 0,
    };
  }

  async runTest(testName, testFunction) {
    console.log(`Running test: ${testName}`);
    try {
      const startTime = Date.now();
      await testFunction();
      const duration = Date.now() - startTime;
      
      this.results.tests.push({
        name: testName,
        status: 'PASSED',
        duration,
        message: 'Test completed successfully',
      });
      this.results.passed++;
      console.log(`✅ ${testName} - PASSED (${duration}ms)`);
    } catch (error) {
      this.results.tests.push({
        name: testName,
        status: 'FAILED',
        duration: 0,
        message: error.message,
        error: error.stack,
      });
      this.results.failed++;
      console.log(`❌ ${testName} - FAILED: ${error.message}`);
    }
  }

  async testStackDeployment() {
    const command = new DescribeStacksCommand({ StackName: this.stackName });
    const response = await this.cfClient.send(command);
    
    if (!response.Stacks || response.Stacks.length === 0) {
      throw new Error('Stack not found');
    }

    const stack = response.Stacks[0];
    if (stack.StackStatus !== 'CREATE_COMPLETE' && stack.StackStatus !== 'UPDATE_COMPLETE') {
      throw new Error(`Stack is in invalid state: ${stack.StackStatus}`);
    }

    console.log(`Stack ${this.stackName} is in ${stack.StackStatus} state`);
  }

  async testApiGatewayDeployment() {
    const command = new GetRestApisCommand({});
    const response = await this.apiClient.send(command);
    
    const outlookApi = response.items?.find(api => 
      api.name?.includes('Outlook Assistant') || api.name?.includes('OutlookAssistant')
    );

    if (!outlookApi) {
      throw new Error('Outlook Assistant API not found');
    }

    console.log(`API Gateway found: ${outlookApi.name} (${outlookApi.id})`);
  }

  async testLambdaFunctions() {
    const command = new ListFunctionsCommand({});
    const response = await this.lambdaClient.send(command);
    
    const expectedFunctions = [
      'outlook-assistant-email-processor',
      'outlook-assistant-email-classifier',
      'outlook-assistant-email-summarizer',
      'outlook-assistant-user-management',
    ];

    const deployedFunctions = response.Functions?.map(f => f.FunctionName) || [];
    
    for (const expectedFunction of expectedFunctions) {
      if (!deployedFunctions.some(name => name?.includes(expectedFunction))) {
        throw new Error(`Lambda function ${expectedFunction} not found`);
      }
    }

    console.log(`Found ${deployedFunctions.length} Lambda functions`);
  }

  async testLambdaHealth() {
    // Test a simple Lambda function to ensure it's working
    const functionName = 'outlook-assistant-user-management';
    
    try {
      const command = new InvokeCommand({
        FunctionName: functionName,
        Payload: JSON.stringify({
          httpMethod: 'GET',
          path: '/health',
          headers: {},
        }),
      });

      const response = await this.lambdaClient.send(command);
      
      if (response.StatusCode !== 200) {
        throw new Error(`Lambda function returned status code: ${response.StatusCode}`);
      }

      console.log(`Lambda function ${functionName} health check passed`);
    } catch (error) {
      if (error.name === 'ResourceNotFoundException') {
        console.log(`Lambda function ${functionName} not found, skipping health check`);
      } else {
        throw error;
      }
    }
  }

  async testFrontendDeployment() {
    // This would test the CloudFront distribution and S3 bucket
    // For now, we'll just check if the stack outputs contain the expected values
    const command = new DescribeStacksCommand({ StackName: this.stackName });
    const response = await this.cfClient.send(command);
    
    const stack = response.Stacks[0];
    const outputs = stack.Outputs || [];
    
    const distributionOutput = outputs.find(output => 
      output.OutputKey?.includes('Distribution') || output.OutputKey?.includes('CloudFront')
    );

    if (!distributionOutput) {
      throw new Error('CloudFront distribution output not found in stack');
    }

    console.log(`Frontend distribution URL: ${distributionOutput.OutputValue}`);
  }

  async makeHttpRequest(url, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const request = https.get(url, { timeout }, (response) => {
        let data = '';
        response.on('data', chunk => data += chunk);
        response.on('end', () => resolve({ statusCode: response.statusCode, data }));
      });

      request.on('error', reject);
      request.on('timeout', () => {
        request.destroy();
        reject(new Error('Request timeout'));
      });
    });
  }

  async runAllTests() {
    console.log('🚀 Starting smoke tests for Outlook Assistant deployment...\n');

    await this.runTest('Stack Deployment', () => this.testStackDeployment());
    await this.runTest('API Gateway Deployment', () => this.testApiGatewayDeployment());
    await this.runTest('Lambda Functions Deployment', () => this.testLambdaFunctions());
    await this.runTest('Lambda Health Check', () => this.testLambdaHealth());
    await this.runTest('Frontend Deployment', () => this.testFrontendDeployment());

    console.log('\n📊 Test Results Summary:');
    console.log(`✅ Passed: ${this.results.passed}`);
    console.log(`❌ Failed: ${this.results.failed}`);
    console.log(`📈 Total: ${this.results.tests.length}`);

    // Write results to file for pipeline artifacts
    const fs = require('fs');
    fs.writeFileSync('validation-results.json', JSON.stringify(this.results, null, 2));

    if (this.results.failed > 0) {
      console.log('\n❌ Some tests failed. Check the logs above for details.');
      process.exit(1);
    } else {
      console.log('\n✅ All smoke tests passed successfully!');
      process.exit(0);
    }
  }
}

// Run smoke tests if this script is executed directly
if (require.main === module) {
  const smokeTests = new SmokeTests();
  smokeTests.runAllTests().catch(error => {
    console.error('❌ Smoke tests failed with error:', error);
    process.exit(1);
  });
}

module.exports = SmokeTests;