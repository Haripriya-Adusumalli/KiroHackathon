#!/usr/bin/env node
const cdk = require('aws-cdk-lib');
const { OutlookAssistantStack } = require('./outlook-assistant-stack');
const { CICDPipelineStack } = require('./cicd-pipeline-stack');

const app = new cdk.App();

// Main application stack
const mainStack = new OutlookAssistantStack(app, 'OutlookAssistantStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});

// CI/CD Pipeline stack (optional - deploy separately)
if (process.env.DEPLOY_CICD === 'true') {
  new CICDPipelineStack(app, 'CICDPipelineStack', {
    frontendBucket: mainStack.frontendBucket,
    distributionId: mainStack.distribution.distributionId,
    env: {
      account: process.env.CDK_DEFAULT_ACCOUNT,
      region: process.env.CDK_DEFAULT_REGION,
    },
  });
}