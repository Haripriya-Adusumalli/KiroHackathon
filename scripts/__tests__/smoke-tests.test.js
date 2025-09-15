const SmokeTests = require('../smoke-tests');
const { mockClient } = require('aws-sdk-client-mock');
const { CloudFormationClient, DescribeStacksCommand } = require('@aws-sdk/client-cloudformation');
const { APIGatewayClient, GetRestApisCommand } = require('@aws-sdk/client-api-gateway');
const { LambdaClient, ListFunctionsCommand, InvokeCommand } = require('@aws-sdk/client-lambda');

// Mock AWS SDK clients
const cfMock = mockClient(CloudFormationClient);
const apiMock = mockClient(APIGatewayClient);
const lambdaMock = mockClient(LambdaClient);

describe('SmokeTests', () => {
  let smokeTests;

  beforeEach(() => {
    smokeTests = new SmokeTests();
    cfMock.reset();
    apiMock.reset();
    lambdaMock.reset();
  });

  describe('testStackDeployment', () => {
    test('should pass when stack is in CREATE_COMPLETE state', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [{
          StackName: 'OutlookAssistantStack',
          StackStatus: 'CREATE_COMPLETE',
        }],
      });

      await expect(smokeTests.testStackDeployment()).resolves.toBeUndefined();
    });

    test('should pass when stack is in UPDATE_COMPLETE state', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [{
          StackName: 'OutlookAssistantStack',
          StackStatus: 'UPDATE_COMPLETE',
        }],
      });

      await expect(smokeTests.testStackDeployment()).resolves.toBeUndefined();
    });

    test('should fail when stack is not found', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [],
      });

      await expect(smokeTests.testStackDeployment()).rejects.toThrow('Stack not found');
    });

    test('should fail when stack is in invalid state', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [{
          StackName: 'OutlookAssistantStack',
          StackStatus: 'ROLLBACK_COMPLETE',
        }],
      });

      await expect(smokeTests.testStackDeployment()).rejects.toThrow('Stack is in invalid state: ROLLBACK_COMPLETE');
    });
  });

  describe('testApiGatewayDeployment', () => {
    test('should pass when Outlook Assistant API is found', async () => {
      apiMock.on(GetRestApisCommand).resolves({
        items: [
          { name: 'Other API', id: 'other-api-id' },
          { name: 'Outlook Assistant API', id: 'outlook-api-id' },
        ],
      });

      await expect(smokeTests.testApiGatewayDeployment()).resolves.toBeUndefined();
    });

    test('should pass when OutlookAssistant API is found', async () => {
      apiMock.on(GetRestApisCommand).resolves({
        items: [
          { name: 'OutlookAssistantApi', id: 'outlook-api-id' },
        ],
      });

      await expect(smokeTests.testApiGatewayDeployment()).resolves.toBeUndefined();
    });

    test('should fail when API is not found', async () => {
      apiMock.on(GetRestApisCommand).resolves({
        items: [
          { name: 'Other API', id: 'other-api-id' },
        ],
      });

      await expect(smokeTests.testApiGatewayDeployment()).rejects.toThrow('Outlook Assistant API not found');
    });

    test('should handle empty API list', async () => {
      apiMock.on(GetRestApisCommand).resolves({
        items: [],
      });

      await expect(smokeTests.testApiGatewayDeployment()).rejects.toThrow('Outlook Assistant API not found');
    });
  });

  describe('testLambdaFunctions', () => {
    test('should pass when all expected functions are found', async () => {
      lambdaMock.on(ListFunctionsCommand).resolves({
        Functions: [
          { FunctionName: 'outlook-assistant-email-processor' },
          { FunctionName: 'outlook-assistant-email-classifier' },
          { FunctionName: 'outlook-assistant-email-summarizer' },
          { FunctionName: 'outlook-assistant-user-management' },
          { FunctionName: 'other-function' },
        ],
      });

      await expect(smokeTests.testLambdaFunctions()).resolves.toBeUndefined();
    });

    test('should fail when a required function is missing', async () => {
      lambdaMock.on(ListFunctionsCommand).resolves({
        Functions: [
          { FunctionName: 'outlook-assistant-email-processor' },
          { FunctionName: 'outlook-assistant-email-classifier' },
          // Missing email-summarizer and user-management
        ],
      });

      await expect(smokeTests.testLambdaFunctions()).rejects.toThrow('Lambda function outlook-assistant-email-summarizer not found');
    });

    test('should handle empty function list', async () => {
      lambdaMock.on(ListFunctionsCommand).resolves({
        Functions: [],
      });

      await expect(smokeTests.testLambdaFunctions()).rejects.toThrow('Lambda function outlook-assistant-email-processor not found');
    });
  });

  describe('testLambdaHealth', () => {
    test('should pass when Lambda function returns 200', async () => {
      lambdaMock.on(InvokeCommand).resolves({
        StatusCode: 200,
        Payload: new TextEncoder().encode(JSON.stringify({ message: 'OK' })),
      });

      await expect(smokeTests.testLambdaHealth()).resolves.toBeUndefined();
    });

    test('should fail when Lambda function returns non-200 status', async () => {
      lambdaMock.on(InvokeCommand).resolves({
        StatusCode: 500,
        Payload: new TextEncoder().encode(JSON.stringify({ error: 'Internal error' })),
      });

      await expect(smokeTests.testLambdaHealth()).rejects.toThrow('Lambda function returned status code: 500');
    });

    test('should handle ResourceNotFoundException gracefully', async () => {
      const error = new Error('Function not found');
      error.name = 'ResourceNotFoundException';
      lambdaMock.on(InvokeCommand).rejects(error);

      // Should not throw, just log and continue
      await expect(smokeTests.testLambdaHealth()).resolves.toBeUndefined();
    });
  });

  describe('testFrontendDeployment', () => {
    test('should pass when distribution output is found', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [{
          StackName: 'OutlookAssistantStack',
          Outputs: [
            { OutputKey: 'DistributionDomainName', OutputValue: 'd123456789.cloudfront.net' },
            { OutputKey: 'OtherOutput', OutputValue: 'other-value' },
          ],
        }],
      });

      await expect(smokeTests.testFrontendDeployment()).resolves.toBeUndefined();
    });

    test('should pass when CloudFront output is found', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [{
          StackName: 'OutlookAssistantStack',
          Outputs: [
            { OutputKey: 'CloudFrontDistributionId', OutputValue: 'E123456789' },
          ],
        }],
      });

      await expect(smokeTests.testFrontendDeployment()).resolves.toBeUndefined();
    });

    test('should fail when no distribution output is found', async () => {
      cfMock.on(DescribeStacksCommand).resolves({
        Stacks: [{
          StackName: 'OutlookAssistantStack',
          Outputs: [
            { OutputKey: 'OtherOutput', OutputValue: 'other-value' },
          ],
        }],
      });

      await expect(smokeTests.testFrontendDeployment()).rejects.toThrow('CloudFront distribution output not found in stack');
    });
  });

  describe('runTest', () => {
    test('should record successful test results', async () => {
      const testFunction = jest.fn().mockResolvedValue(undefined);
      
      await smokeTests.runTest('Test Name', testFunction);

      expect(smokeTests.results.passed).toBe(1);
      expect(smokeTests.results.failed).toBe(0);
      expect(smokeTests.results.tests).toHaveLength(1);
      expect(smokeTests.results.tests[0]).toMatchObject({
        name: 'Test Name',
        status: 'PASSED',
        message: 'Test completed successfully',
      });
    });

    test('should record failed test results', async () => {
      const testFunction = jest.fn().mockRejectedValue(new Error('Test error'));
      
      await smokeTests.runTest('Test Name', testFunction);

      expect(smokeTests.results.passed).toBe(0);
      expect(smokeTests.results.failed).toBe(1);
      expect(smokeTests.results.tests).toHaveLength(1);
      expect(smokeTests.results.tests[0]).toMatchObject({
        name: 'Test Name',
        status: 'FAILED',
        message: 'Test error',
      });
    });
  });
});