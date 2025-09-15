import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { CICDPipelineStack } from '../cicd-pipeline-stack';

describe('CICDPipelineStack', () => {
  let app: App;
  let stack: Stack;
  let frontendBucket: Bucket;

  beforeEach(() => {
    app = new App();
    
    // Create a mock frontend bucket
    const mockStack = new Stack(app, 'MockStack');
    frontendBucket = new Bucket(mockStack, 'MockFrontendBucket');
  });

  test('creates CodeCommit repository', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    template.hasResourceProperties('AWS::CodeCommit::Repository', {
      RepositoryName: 'outlook-assistant',
      RepositoryDescription: 'Outlook Assistant application source code',
    });
  });

  test('creates CodePipeline with correct stages', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    template.hasResourceProperties('AWS::CodePipeline::Pipeline', {
      Name: 'outlook-assistant-pipeline',
    });

    // Check for pipeline stages
    const pipeline = template.findResources('AWS::CodePipeline::Pipeline');
    const pipelineResource = Object.values(pipeline)[0] as any;
    const stages = pipelineResource.Properties.Stages;

    expect(stages).toHaveLength(4);
    expect(stages[0].Name).toBe('Source');
    expect(stages[1].Name).toBe('Build');
    expect(stages[2].Name).toBe('Deploy');
    expect(stages[3].Name).toBe('Validate');
  });

  test('creates CodeBuild projects', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    // Lambda build project
    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'outlook-assistant-lambda-build',
    });

    // Frontend build project
    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'outlook-assistant-frontend-build',
    });

    // Validation project
    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'outlook-assistant-validation',
    });
  });

  test('creates S3 bucket for pipeline artifacts', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: {
        'Fn::Sub': 'outlook-assistant-pipeline-artifacts-${AWS::AccountId}',
      },
    });
  });

  test('creates IAM role with correct permissions', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          {
            Action: 'sts:AssumeRole',
            Effect: 'Allow',
            Principal: {
              Service: 'codebuild.amazonaws.com',
            },
          },
        ],
      },
    });

    // Check for policy with required permissions
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Allow',
            Action: [
              'lambda:*',
              'cloudformation:*',
              'iam:*',
              's3:*',
              'dynamodb:*',
              'apigateway:*',
              'cognito-idp:*',
              'cognito-identity:*',
              'secretsmanager:*',
              'events:*',
              'scheduler:*',
              'sns:*',
              'ses:*',
              'comprehend:*',
              'bedrock:*',
              'sagemaker:*',
              'textract:*',
              'states:*',
              'cloudfront:CreateInvalidation',
              'cloudfront:GetInvalidation',
              'cloudfront:ListInvalidations',
            ],
            Resource: '*',
          },
        ],
      },
    });
  });

  test('configures build specs correctly', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    // Check lambda build project has correct build spec
    const buildProjects = template.findResources('AWS::CodeBuild::Project');
    const lambdaBuildProject = Object.values(buildProjects).find(
      (project: any) => project.Properties.Name === 'outlook-assistant-lambda-build'
    ) as any;

    expect(lambdaBuildProject.Properties.Source.BuildSpec).toContain('npm ci');
    expect(lambdaBuildProject.Properties.Source.BuildSpec).toContain('npm test');
    expect(lambdaBuildProject.Properties.Source.BuildSpec).toContain('npm run build');
    expect(lambdaBuildProject.Properties.Source.BuildSpec).toContain('npm run synth');
  });

  test('enables caching for build projects', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Cache: {
        Type: 'LOCAL',
        Modes: ['LOCAL_DOCKER_LAYER_CACHE', 'LOCAL_CUSTOM_CACHE'],
      },
    });
  });

  test('sets appropriate timeouts', () => {
    const cicdStack = new CICDPipelineStack(app, 'TestCICDStack', {
      frontendBucket,
      distributionId: 'test-distribution-id',
    });

    const template = Template.fromStack(cicdStack);

    // Lambda build project should have 30 minute timeout
    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'outlook-assistant-lambda-build',
      TimeoutInMinutes: 30,
    });

    // Frontend build project should have 20 minute timeout
    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'outlook-assistant-frontend-build',
      TimeoutInMinutes: 20,
    });

    // Validation project should have 10 minute timeout
    template.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'outlook-assistant-validation',
      TimeoutInMinutes: 10,
    });
  });
});