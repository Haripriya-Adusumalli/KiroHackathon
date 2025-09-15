import { ModelDeploymentService } from '../model-deployment-service';
import { mockClient } from 'aws-sdk-client-mock';
import { 
  SageMakerClient, 
  CreateModelCommand,
  CreateEndpointConfigCommand,
  CreateEndpointCommand,
  UpdateEndpointCommand,
  DescribeEndpointCommand,
  ListEndpointsCommand,
  DeleteEndpointCommand,
  EndpointStatus
} from '@aws-sdk/client-sagemaker';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

// Mock AWS clients
const sagemakerMock = mockClient(SageMakerClient);
const cloudWatchMock = mockClient(CloudWatchClient);

// Mock environment variables
process.env.AWS_REGION = 'us-east-1';
process.env.SAGEMAKER_ROLE_ARN = 'arn:aws:iam::123456789012:role/SageMakerRole';

describe('ModelDeploymentService', () => {
  let service: ModelDeploymentService;

  beforeEach(() => {
    service = new ModelDeploymentService();
    sagemakerMock.reset();
    cloudWatchMock.reset();
  });

  describe('deployModel', () => {
    it('should deploy a new model successfully', async () => {
      // Mock SageMaker responses
      sagemakerMock.on(CreateModelCommand).resolves({});
      sagemakerMock.on(CreateEndpointConfigCommand).resolves({});
      sagemakerMock.on(CreateEndpointCommand).resolves({});
      sagemakerMock.on(DescribeEndpointCommand)
        .resolvesOnce({
          EndpointName: 'test-endpoint',
          EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/test-endpoint',
          EndpointStatus: EndpointStatus.Creating,
          CreationTime: new Date(),
          LastModifiedTime: new Date(),
          ProductionVariants: [],
        })
        .resolves({
          EndpointName: 'test-endpoint',
          EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/test-endpoint',
          EndpointStatus: EndpointStatus.InService,
          CreationTime: new Date(),
          LastModifiedTime: new Date(),
          ProductionVariants: [
            {
              VariantName: 'primary',
              ModelName: 'test-model',
              InstanceType: 'ml.t2.medium',
              CurrentWeight: 100,
              DesiredWeight: 100,
              CurrentInstanceCount: 1,
              DesiredInstanceCount: 1,
            },
          ],
        });

      const config = {
        modelName: 'test-model',
        modelArtifactUrl: 's3://bucket/model.tar.gz',
        endpointName: 'test-endpoint',
        instanceType: 'ml.t2.medium',
        instanceCount: 1,
      };

      const result = await service.deployModel(config);

      expect(result.endpointName).toBe('test-endpoint');
      expect(result.endpointStatus).toBe(EndpointStatus.InService);
      expect(result.productionVariants).toHaveLength(1);
      expect(sagemakerMock.commandCalls(CreateModelCommand)).toHaveLength(1);
      expect(sagemakerMock.commandCalls(CreateEndpointConfigCommand)).toHaveLength(1);
      expect(sagemakerMock.commandCalls(CreateEndpointCommand)).toHaveLength(1);
    });

    it('should handle model creation failure', async () => {
      sagemakerMock.on(CreateModelCommand).rejects(new Error('Model creation failed'));

      const config = {
        modelName: 'test-model',
        modelArtifactUrl: 's3://bucket/model.tar.gz',
        endpointName: 'test-endpoint',
        instanceType: 'ml.t2.medium',
        instanceCount: 1,
      };

      await expect(service.deployModel(config)).rejects.toThrow('Model creation failed');
    });
  });

  describe('deployABTestModel', () => {
    it('should deploy A/B test models with traffic splitting', async () => {
      // Mock SageMaker responses
      sagemakerMock.on(CreateModelCommand).resolves({});
      sagemakerMock.on(CreateEndpointConfigCommand).resolves({});
      sagemakerMock.on(CreateEndpointCommand).resolves({});
      sagemakerMock.on(DescribeEndpointCommand)
        .resolvesOnce({
          EndpointName: 'ab-test-endpoint',
          EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/ab-test-endpoint',
          EndpointStatus: EndpointStatus.Creating,
          CreationTime: new Date(),
          LastModifiedTime: new Date(),
          ProductionVariants: [],
        })
        .resolves({
          EndpointName: 'ab-test-endpoint',
          EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/ab-test-endpoint',
          EndpointStatus: EndpointStatus.InService,
          CreationTime: new Date(),
          LastModifiedTime: new Date(),
          ProductionVariants: [
            {
              VariantName: 'model-a',
              ModelName: 'model-a',
              InstanceType: 'ml.t2.medium',
              CurrentWeight: 70,
              DesiredWeight: 70,
              CurrentInstanceCount: 1,
              DesiredInstanceCount: 1,
            },
            {
              VariantName: 'model-b',
              ModelName: 'model-b',
              InstanceType: 'ml.t2.medium',
              CurrentWeight: 30,
              DesiredWeight: 30,
              CurrentInstanceCount: 1,
              DesiredInstanceCount: 1,
            },
          ],
        });

      const modelAConfig = {
        modelName: 'model-a',
        modelArtifactUrl: 's3://bucket/model-a.tar.gz',
        endpointName: 'ab-test-endpoint',
        instanceType: 'ml.t2.medium',
        instanceCount: 1,
      };

      const modelBConfig = {
        modelName: 'model-b',
        modelArtifactUrl: 's3://bucket/model-b.tar.gz',
        endpointName: 'ab-test-endpoint',
        instanceType: 'ml.t2.medium',
        instanceCount: 1,
      };

      const result = await service.deployABTestModel(modelAConfig, modelBConfig, 70);

      expect(result.endpointName).toBe('ab-test-endpoint');
      expect(result.productionVariants).toHaveLength(2);
      expect(result.productionVariants[0].currentWeight).toBe(70);
      expect(result.productionVariants[1].currentWeight).toBe(30);
      expect(sagemakerMock.commandCalls(CreateModelCommand)).toHaveLength(2);
    });
  });

  describe('updateTrafficSplit', () => {
    it('should update traffic distribution for A/B testing', async () => {
      // Mock existing endpoint with 2 variants
      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'ab-test-endpoint',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/ab-test-endpoint',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [
          {
            VariantName: 'model-a',
            ModelName: 'model-a',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 50,
            DesiredWeight: 50,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
          {
            VariantName: 'model-b',
            ModelName: 'model-b',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 50,
            DesiredWeight: 50,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
        ],
      });

      sagemakerMock.on(CreateEndpointConfigCommand).resolves({});
      sagemakerMock.on(UpdateEndpointCommand).resolves({});

      await service.updateTrafficSplit('ab-test-endpoint', 80);

      expect(sagemakerMock.commandCalls(CreateEndpointConfigCommand)).toHaveLength(1);
      expect(sagemakerMock.commandCalls(UpdateEndpointCommand)).toHaveLength(1);

      // Verify the endpoint config was created with correct weights
      const createConfigCall = sagemakerMock.commandCalls(CreateEndpointConfigCommand)[0];
      const variants = createConfigCall.args[0].input.ProductionVariants;
      expect(variants[0].InitialVariantWeight).toBe(80);
      expect(variants[1].InitialVariantWeight).toBe(20);
    });

    it('should throw error for endpoint without exactly 2 variants', async () => {
      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'single-variant-endpoint',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/single-variant-endpoint',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [
          {
            VariantName: 'primary',
            ModelName: 'model',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 100,
            DesiredWeight: 100,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
        ],
      });

      await expect(service.updateTrafficSplit('single-variant-endpoint', 80))
        .rejects.toThrow('Endpoint must have exactly 2 variants for A/B testing');
    });
  });

  describe('promoteWinningModel', () => {
    it('should promote winning model to production', async () => {
      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'ab-test-endpoint',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/ab-test-endpoint',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [
          {
            VariantName: 'model-a',
            ModelName: 'model-a',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 70,
            DesiredWeight: 70,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
          {
            VariantName: 'model-b',
            ModelName: 'model-b',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 30,
            DesiredWeight: 30,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
        ],
      });

      sagemakerMock.on(CreateEndpointConfigCommand).resolves({});
      sagemakerMock.on(UpdateEndpointCommand).resolves({});

      await service.promoteWinningModel('ab-test-endpoint', 'model-b');

      expect(sagemakerMock.commandCalls(CreateEndpointConfigCommand)).toHaveLength(1);
      expect(sagemakerMock.commandCalls(UpdateEndpointCommand)).toHaveLength(1);

      // Verify the endpoint config was created with only the winning model
      const createConfigCall = sagemakerMock.commandCalls(CreateEndpointConfigCommand)[0];
      const variants = createConfigCall.args[0].input.ProductionVariants;
      expect(variants).toHaveLength(1);
      expect(variants[0].VariantName).toBe('production');
      expect(variants[0].ModelName).toBe('model-b');
      expect(variants[0].InitialVariantWeight).toBe(100);
    });

    it('should throw error for non-existent variant', async () => {
      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'ab-test-endpoint',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/ab-test-endpoint',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [
          {
            VariantName: 'model-a',
            ModelName: 'model-a',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 100,
            DesiredWeight: 100,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
        ],
      });

      await expect(service.promoteWinningModel('ab-test-endpoint', 'model-b'))
        .rejects.toThrow('Variant model-b not found in endpoint');
    });
  });

  describe('listEndpoints', () => {
    it('should list all active endpoints', async () => {
      sagemakerMock.on(ListEndpointsCommand).resolves({
        Endpoints: [
          {
            EndpointName: 'endpoint-1',
            EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/endpoint-1',
            EndpointStatus: EndpointStatus.InService,
            CreationTime: new Date(),
            LastModifiedTime: new Date(),
          },
          {
            EndpointName: 'endpoint-2',
            EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/endpoint-2',
            EndpointStatus: EndpointStatus.InService,
            CreationTime: new Date(),
            LastModifiedTime: new Date(),
          },
        ],
      });

      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'endpoint-1',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/endpoint-1',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [],
      });

      const endpoints = await service.listEndpoints();

      expect(endpoints).toHaveLength(2);
      expect(sagemakerMock.commandCalls(ListEndpointsCommand)).toHaveLength(1);
    });
  });

  describe('monitorEndpoint', () => {
    it('should send monitoring metrics to CloudWatch', async () => {
      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'test-endpoint',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/test-endpoint',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [
          {
            VariantName: 'primary',
            ModelName: 'test-model',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 100,
            DesiredWeight: 100,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
        ],
      });

      cloudWatchMock.on(PutMetricDataCommand).resolves({});

      await service.monitorEndpoint('test-endpoint');

      expect(cloudWatchMock.commandCalls(PutMetricDataCommand)).toHaveLength(3);
      
      // Verify metrics were sent
      const metricCalls = cloudWatchMock.commandCalls(PutMetricDataCommand);
      const metricNames = metricCalls.map(call => call.args[0].input.MetricData?.[0]?.MetricName);
      expect(metricNames).toContain('EndpointStatus');
      expect(metricNames).toContain('VariantWeight');
      expect(metricNames).toContain('InstanceCount');
    });
  });

  describe('deleteEndpoint', () => {
    it('should delete endpoint successfully', async () => {
      sagemakerMock.on(DescribeEndpointCommand).resolves({
        EndpointName: 'test-endpoint',
        EndpointArn: 'arn:aws:sagemaker:us-east-1:123456789012:endpoint/test-endpoint',
        EndpointStatus: EndpointStatus.InService,
        CreationTime: new Date(),
        LastModifiedTime: new Date(),
        ProductionVariants: [
          {
            VariantName: 'primary',
            ModelName: 'test-model',
            InstanceType: 'ml.t2.medium',
            CurrentWeight: 100,
            DesiredWeight: 100,
            CurrentInstanceCount: 1,
            DesiredInstanceCount: 1,
          },
        ],
      });

      sagemakerMock.on(DeleteEndpointCommand).resolves({});

      await service.deleteEndpoint('test-endpoint', false);

      expect(sagemakerMock.commandCalls(DeleteEndpointCommand)).toHaveLength(1);
      expect(sagemakerMock.commandCalls(DeleteEndpointCommand)[0].args[0].input.EndpointName)
        .toBe('test-endpoint');
    });
  });
});