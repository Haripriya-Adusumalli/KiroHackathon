#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { OutlookAssistantStackWithAuth } from './outlook-assistant-stack-with-auth';

const app = new cdk.App();

// Main application stack with authentication
const mainStack = new OutlookAssistantStackWithAuth(app, 'OutlookAssistantStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});