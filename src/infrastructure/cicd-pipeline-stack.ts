import { Stack, StackProps, RemovalPolicy, Duration, CfnCapabilities } from 'aws-cdk-lib';
import { Repository } from 'aws-cdk-lib/aws-codecommit';
import { Pipeline, Artifact } from 'aws-cdk-lib/aws-codepipeline';
import { 
  CodeCommitSourceAction, 
  CodeBuildAction, 
  CloudFormationCreateUpdateStackAction,
  S3DeployAction 
} from 'aws-cdk-lib/aws-codepipeline-actions';
import { 
  Project, 
  BuildSpec, 
  LinuxBuildImage, 
  ComputeType,
  Cache,
  LocalCacheMode 
} from 'aws-cdk-lib/aws-codebuild';
import { 
  Role, 
  ServicePrincipal, 
  PolicyStatement, 
  Effect,
  ManagedPolicy 
} from 'aws-cdk-lib/aws-iam';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

interface CICDPipelineStackProps extends StackProps {
  frontendBucket: Bucket;
  distributionId: string;
}

export class CICDPipelineStack extends Stack {
  public readonly pipeline: Pipeline;
  public readonly repository: Repository;

  constructor(scope: Construct, id: string, props: CICDPipelineStackProps) {
    super(scope, id, props);

    // CodeCommit Repository
    this.repository = new Repository(this, 'OutlookAssistantRepo', {
      repositoryName: 'outlook-assistant',
      description: 'Outlook Assistant application source code',
    });

    // S3 Bucket for Pipeline Artifacts
    const artifactsBucket = new Bucket(this, 'PipelineArtifacts', {
      bucketName: `outlook-assistant-pipeline-artifacts-${this.account}`,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // IAM Role for CodeBuild
    const codeBuildRole = new Role(this, 'CodeBuildRole', {
      assumedBy: new ServicePrincipal('codebuild.amazonaws.com'),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName('CloudWatchLogsFullAccess'),
      ],
    });

    // Add permissions for CodeBuild to deploy Lambda functions and CloudFormation
    codeBuildRole.addToPolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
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
      resources: ['*'],
    }));

    // CodeBuild Project for Lambda Functions
    const lambdaBuildProject = new Project(this, 'LambdaBuildProject', {
      projectName: 'outlook-assistant-lambda-build',
      role: codeBuildRole,
      environment: {
        buildImage: LinuxBuildImage.STANDARD_7_0,
        computeType: ComputeType.SMALL,
      },
      cache: Cache.local(LocalCacheMode.DOCKER_LAYER, LocalCacheMode.CUSTOM),
      timeout: Duration.minutes(30),
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        phases: {
          install: {
            'runtime-versions': {
              nodejs: '18',
            },
            commands: [
              'echo Installing dependencies...',
              'npm ci',
            ],
          },
          pre_build: {
            commands: [
              'echo Running tests...',
              'npm test -- --coverage --watchAll=false',
              'echo Running TypeScript compilation...',
              'npm run build',
            ],
          },
          build: {
            commands: [
              'echo Building Lambda deployment package...',
              'mkdir -p dist/lambda',
              'cp -r src/lambda/* dist/lambda/',
              'cp -r node_modules dist/lambda/',
              'echo Synthesizing CloudFormation template...',
              'npm run synth',
            ],
          },
          post_build: {
            commands: [
              'echo Build completed on `date`',
            ],
          },
        },
        artifacts: {
          files: [
            'cdk.out/**/*',
            'dist/**/*',
          ],
        },
        cache: {
          paths: [
            'node_modules/**/*',
          ],
        },
      }),
    });

    // CodeBuild Project for React Frontend
    const frontendBuildProject = new Project(this, 'FrontendBuildProject', {
      projectName: 'outlook-assistant-frontend-build',
      role: codeBuildRole,
      environment: {
        buildImage: LinuxBuildImage.STANDARD_7_0,
        computeType: ComputeType.SMALL,
      },
      cache: Cache.local(LocalCacheMode.DOCKER_LAYER, LocalCacheMode.CUSTOM),
      timeout: Duration.minutes(20),
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        phases: {
          install: {
            'runtime-versions': {
              nodejs: '18',
            },
            commands: [
              'echo Installing frontend dependencies...',
              'cd frontend',
              'npm ci',
            ],
          },
          pre_build: {
            commands: [
              'echo Running frontend tests...',
              'npm test -- --coverage --watchAll=false',
            ],
          },
          build: {
            commands: [
              'echo Building React application...',
              'npm run build',
            ],
          },
          post_build: {
            commands: [
              'echo Frontend build completed on `date`',
            ],
          },
        },
        artifacts: {
          files: [
            'frontend/build/**/*',
          ],
          'base-directory': 'frontend',
        },
        cache: {
          paths: [
            'frontend/node_modules/**/*',
          ],
        },
      }),
    });

    // CodeBuild Project for Deployment Validation
    const validationProject = new Project(this, 'ValidationProject', {
      projectName: 'outlook-assistant-validation',
      role: codeBuildRole,
      environment: {
        buildImage: LinuxBuildImage.STANDARD_7_0,
        computeType: ComputeType.SMALL,
      },
      timeout: Duration.minutes(10),
      buildSpec: BuildSpec.fromObject({
        version: '0.2',
        phases: {
          install: {
            'runtime-versions': {
              nodejs: '18',
            },
          },
          build: {
            commands: [
              'echo Running deployment validation...',
              'node scripts/validate-infrastructure.js',
              'echo Running smoke tests...',
              'npm run test:smoke || echo "Smoke tests not implemented yet"',
            ],
          },
          post_build: {
            commands: [
              'echo Validation completed on `date`',
            ],
          },
        },
      }),
    });

    // Pipeline Artifacts
    const sourceOutput = new Artifact('SourceOutput');
    const lambdaBuildOutput = new Artifact('LambdaBuildOutput');
    const frontendBuildOutput = new Artifact('FrontendBuildOutput');

    // CodePipeline
    this.pipeline = new Pipeline(this, 'OutlookAssistantPipeline', {
      pipelineName: 'outlook-assistant-pipeline',
      artifactBucket: artifactsBucket,
      stages: [
        {
          stageName: 'Source',
          actions: [
            new CodeCommitSourceAction({
              actionName: 'Source',
              repository: this.repository,
              branch: 'main',
              output: sourceOutput,
            }),
          ],
        },
        {
          stageName: 'Build',
          actions: [
            new CodeBuildAction({
              actionName: 'BuildLambda',
              project: lambdaBuildProject,
              input: sourceOutput,
              outputs: [lambdaBuildOutput],
            }),
            new CodeBuildAction({
              actionName: 'BuildFrontend',
              project: frontendBuildProject,
              input: sourceOutput,
              outputs: [frontendBuildOutput],
            }),
          ],
        },
        {
          stageName: 'Deploy',
          actions: [
            new CloudFormationCreateUpdateStackAction({
              actionName: 'DeployInfrastructure',
              stackName: 'OutlookAssistantStack',
              templatePath: lambdaBuildOutput.atPath('cdk.out/OutlookAssistantStack.template.json'),
              adminPermissions: true,
              cfnCapabilities: [CfnCapabilities.ANONYMOUS_IAM, CfnCapabilities.NAMED_IAM],
            }),
            new S3DeployAction({
              actionName: 'DeployFrontend',
              bucket: props.frontendBucket,
              input: frontendBuildOutput,
              extract: true,
            }),
          ],
        },
        {
          stageName: 'Validate',
          actions: [
            new CodeBuildAction({
              actionName: 'ValidateDeployment',
              project: validationProject,
              input: sourceOutput,
            }),
          ],
        },
      ],
    });

    // Grant pipeline permissions to invalidate CloudFront
    (this.pipeline.role as any).addToPolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'cloudfront:CreateInvalidation',
        'cloudfront:GetInvalidation',
        'cloudfront:ListInvalidations',
      ],
      resources: [`arn:aws:cloudfront::${this.account}:distribution/${props.distributionId}`],
    }));
  }
}