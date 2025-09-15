import { 
  SageMakerClient, 
  CreateModelCommand,
  CreateEndpointConfigCommand,
  CreateEndpointCommand,
  UpdateEndpointCommand,
  DeleteEndpointCommand,
  DeleteEndpointConfigCommand,
  DeleteModelCommand,
  DescribeEndpointCommand,
  DescribeModelCommand,
  ListEndpointsCommand,
  ListModelsCommand,
  EndpointStatus,
  ModelPackageSummary,
  ListModelPackagesCommand
} from '@aws-sdk/client-sagemaker';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

// AWS Clients
const sagemakerClient = new SageMakerClient({ region: process.env.AWS_REGION });
const cloudWatchClient = new CloudWatchClient({ region: process.env.AWS_REGION });

// Environment variables
const SAGEMAKER_ROLE_ARN = process.env.SAGEMAKER_ROLE_ARN;
const MODEL_REGISTRY_NAME = process.env.MODEL_REGISTRY_NAME || 'outlook-assistant-classifier';

export interface ModelDeploymentConfig {
  modelName: string;
  modelArtifactUrl: string;
  endpointName: string;
  instanceType: string;
  instanceCount: number;
  variantName?: string;
  initialWeight?: number;
  autoScaling?: {
    minCapacity: number;
    maxCapacity: number;
    targetValue: number;
  };
}

export interface EndpointInfo {
  endpointName: string;
  endpointArn: string;
  endpointStatus: EndpointStatus;
  creationTime: Date;
  lastModifiedTime: Date;
  productionVariants: ProductionVariantInfo[];
}

export interface ProductionVariantInfo {
  variantName: string;
  modelName: string;
  instanceType: string;
  currentWeight: number;
  desiredWeight: number;
  currentInstanceCount: number;
  desiredInstanceCount: number;
}

export interface ModelInfo {
  modelName: string;
  modelArn: string;
  creationTime: Date;
  executionRoleArn: string;
  primaryContainer: {
    image: string;
    modelDataUrl: string;
  };
}

/**
 * Service for managing SageMaker model deployments and endpoints
 */
export class ModelDeploymentService {
  /**
   * Deploy a new model to a SageMaker endpoint
   */
  async deployModel(config: ModelDeploymentConfig): Promise<EndpointInfo> {
    try {
      console.log(`Starting model deployment: ${config.modelName}`);

      // Step 1: Create SageMaker model
      await this.createModel(config);

      // Step 2: Create endpoint configuration
      await this.createEndpointConfig(config);

      // Step 3: Create or update endpoint
      const endpointInfo = await this.createOrUpdateEndpoint(config);

      // Step 4: Wait for endpoint to be in service
      await this.waitForEndpointInService(config.endpointName);

      console.log(`Model deployment completed: ${config.endpointName}`);
      return endpointInfo;
    } catch (error) {
      console.error('Model deployment error:', error);
      throw error;
    }
  }

  /**
   * Deploy model for A/B testing with traffic splitting
   */
  async deployABTestModel(
    modelAConfig: ModelDeploymentConfig,
    modelBConfig: ModelDeploymentConfig,
    trafficSplit: number // Percentage for model A (0-100)
  ): Promise<EndpointInfo> {
    try {
      console.log(`Starting A/B test deployment: ${modelAConfig.endpointName}`);

      // Create both models
      await this.createModel(modelAConfig);
      await this.createModel(modelBConfig);

      // Create endpoint configuration with both variants
      const endpointConfigName = `${modelAConfig.endpointName}-config-${Date.now()}`;
      
      const command = new CreateEndpointConfigCommand({
        EndpointConfigName: endpointConfigName,
        ProductionVariants: [
          {
            VariantName: 'model-a',
            ModelName: modelAConfig.modelName,
            InitialInstanceCount: modelAConfig.instanceCount,
            InstanceType: modelAConfig.instanceType,
            InitialVariantWeight: trafficSplit,
          },
          {
            VariantName: 'model-b',
            ModelName: modelBConfig.modelName,
            InitialInstanceCount: modelBConfig.instanceCount,
            InstanceType: modelBConfig.instanceType,
            InitialVariantWeight: 100 - trafficSplit,
          },
        ],
        Tags: [
          {
            Key: 'Project',
            Value: 'outlook-assistant',
          },
          {
            Key: 'Type',
            Value: 'ab-test',
          },
        ],
      });

      await sagemakerClient.send(command);

      // Create or update endpoint
      const endpointExists = await this.endpointExists(modelAConfig.endpointName);
      
      if (endpointExists) {
        await this.updateEndpoint(modelAConfig.endpointName, endpointConfigName);
      } else {
        await this.createEndpoint(modelAConfig.endpointName, endpointConfigName);
      }

      // Wait for endpoint to be in service
      await this.waitForEndpointInService(modelAConfig.endpointName);

      const endpointInfo = await this.getEndpointInfo(modelAConfig.endpointName);
      console.log(`A/B test deployment completed: ${modelAConfig.endpointName}`);
      
      return endpointInfo;
    } catch (error) {
      console.error('A/B test deployment error:', error);
      throw error;
    }
  }

  /**
   * Update traffic distribution for A/B testing
   */
  async updateTrafficSplit(
    endpointName: string,
    trafficSplit: number // Percentage for model A (0-100)
  ): Promise<void> {
    try {
      console.log(`Updating traffic split for ${endpointName}: ${trafficSplit}% / ${100 - trafficSplit}%`);

      // Get current endpoint configuration
      const endpointInfo = await this.getEndpointInfo(endpointName);
      
      if (endpointInfo.productionVariants.length !== 2) {
        throw new Error('Endpoint must have exactly 2 variants for A/B testing');
      }

      // Create new endpoint configuration with updated weights
      const newConfigName = `${endpointName}-config-${Date.now()}`;
      
      const command = new CreateEndpointConfigCommand({
        EndpointConfigName: newConfigName,
        ProductionVariants: [
          {
            VariantName: 'model-a',
            ModelName: endpointInfo.productionVariants[0].modelName,
            InitialInstanceCount: endpointInfo.productionVariants[0].currentInstanceCount,
            InstanceType: endpointInfo.productionVariants[0].instanceType,
            InitialVariantWeight: trafficSplit,
          },
          {
            VariantName: 'model-b',
            ModelName: endpointInfo.productionVariants[1].modelName,
            InitialInstanceCount: endpointInfo.productionVariants[1].currentInstanceCount,
            InstanceType: endpointInfo.productionVariants[1].instanceType,
            InitialVariantWeight: 100 - trafficSplit,
          },
        ],
      });

      await sagemakerClient.send(command);

      // Update endpoint
      await this.updateEndpoint(endpointName, newConfigName);
      await this.waitForEndpointInService(endpointName);

      console.log(`Traffic split updated successfully for ${endpointName}`);
    } catch (error) {
      console.error('Update traffic split error:', error);
      throw error;
    }
  }

  /**
   * Promote winning model from A/B test to production
   */
  async promoteWinningModel(
    endpointName: string,
    winningVariant: 'model-a' | 'model-b'
  ): Promise<void> {
    try {
      console.log(`Promoting ${winningVariant} to production for ${endpointName}`);

      const endpointInfo = await this.getEndpointInfo(endpointName);
      const winningModel = endpointInfo.productionVariants.find(
        variant => variant.variantName === winningVariant
      );

      if (!winningModel) {
        throw new Error(`Variant ${winningVariant} not found in endpoint`);
      }

      // Create new endpoint configuration with only the winning model
      const newConfigName = `${endpointName}-production-${Date.now()}`;
      
      const command = new CreateEndpointConfigCommand({
        EndpointConfigName: newConfigName,
        ProductionVariants: [
          {
            VariantName: 'production',
            ModelName: winningModel.modelName,
            InitialInstanceCount: winningModel.currentInstanceCount,
            InstanceType: winningModel.instanceType,
            InitialVariantWeight: 100,
          },
        ],
        Tags: [
          {
            Key: 'Project',
            Value: 'outlook-assistant',
          },
          {
            Key: 'Type',
            Value: 'production',
          },
        ],
      });

      await sagemakerClient.send(command);

      // Update endpoint
      await this.updateEndpoint(endpointName, newConfigName);
      await this.waitForEndpointInService(endpointName);

      console.log(`Successfully promoted ${winningVariant} to production`);
    } catch (error) {
      console.error('Promote winning model error:', error);
      throw error;
    }
  }

  /**
   * Get endpoint information
   */
  async getEndpointInfo(endpointName: string): Promise<EndpointInfo> {
    try {
      const command = new DescribeEndpointCommand({
        EndpointName: endpointName,
      });

      const result = await sagemakerClient.send(command);

      return {
        endpointName: result.EndpointName!,
        endpointArn: result.EndpointArn!,
        endpointStatus: result.EndpointStatus!,
        creationTime: result.CreationTime!,
        lastModifiedTime: result.LastModifiedTime!,
        productionVariants: result.ProductionVariants?.map(variant => ({
          variantName: variant.VariantName!,
          modelName: variant.ModelName!,
          instanceType: variant.InstanceType!,
          currentWeight: variant.CurrentWeight!,
          desiredWeight: variant.DesiredWeight!,
          currentInstanceCount: variant.CurrentInstanceCount!,
          desiredInstanceCount: variant.DesiredInstanceCount!,
        })) || [],
      };
    } catch (error) {
      console.error('Get endpoint info error:', error);
      throw error;
    }
  }

  /**
   * List all active endpoints
   */
  async listEndpoints(): Promise<EndpointInfo[]> {
    try {
      const command = new ListEndpointsCommand({
        StatusEquals: 'InService',
        MaxResults: 100,
      });

      const result = await sagemakerClient.send(command);
      const endpoints: EndpointInfo[] = [];

      if (result.Endpoints) {
        for (const endpoint of result.Endpoints) {
          try {
            const info = await this.getEndpointInfo(endpoint.EndpointName!);
            endpoints.push(info);
          } catch (error) {
            console.warn(`Failed to get info for endpoint ${endpoint.EndpointName}:`, error);
          }
        }
      }

      return endpoints;
    } catch (error) {
      console.error('List endpoints error:', error);
      throw error;
    }
  }

  /**
   * Delete endpoint and associated resources
   */
  async deleteEndpoint(endpointName: string, deleteModel: boolean = false): Promise<void> {
    try {
      console.log(`Deleting endpoint: ${endpointName}`);

      // Get endpoint info before deletion
      let endpointInfo: EndpointInfo | null = null;
      try {
        endpointInfo = await this.getEndpointInfo(endpointName);
      } catch (error) {
        console.warn('Could not get endpoint info before deletion:', error);
      }

      // Delete endpoint
      const deleteEndpointCommand = new DeleteEndpointCommand({
        EndpointName: endpointName,
      });
      await sagemakerClient.send(deleteEndpointCommand);

      // Optionally delete associated models
      if (deleteModel && endpointInfo) {
        for (const variant of endpointInfo.productionVariants) {
          try {
            await this.deleteModel(variant.modelName);
          } catch (error) {
            console.warn(`Failed to delete model ${variant.modelName}:`, error);
          }
        }
      }

      console.log(`Successfully deleted endpoint: ${endpointName}`);
    } catch (error) {
      console.error('Delete endpoint error:', error);
      throw error;
    }
  }

  /**
   * Monitor endpoint performance and send metrics to CloudWatch
   */
  async monitorEndpoint(endpointName: string): Promise<void> {
    try {
      const endpointInfo = await this.getEndpointInfo(endpointName);

      // Send endpoint status metric
      await this.sendCloudWatchMetric(
        'EndpointStatus',
        endpointInfo.endpointStatus === 'InService' ? 1 : 0,
        'None',
        [{ Name: 'EndpointName', Value: endpointName }]
      );

      // Send variant metrics
      for (const variant of endpointInfo.productionVariants) {
        await this.sendCloudWatchMetric(
          'VariantWeight',
          variant.currentWeight,
          'Percent',
          [
            { Name: 'EndpointName', Value: endpointName },
            { Name: 'VariantName', Value: variant.variantName },
          ]
        );

        await this.sendCloudWatchMetric(
          'InstanceCount',
          variant.currentInstanceCount,
          'Count',
          [
            { Name: 'EndpointName', Value: endpointName },
            { Name: 'VariantName', Value: variant.variantName },
          ]
        );
      }

      console.log(`Sent monitoring metrics for endpoint: ${endpointName}`);
    } catch (error) {
      console.error('Monitor endpoint error:', error);
      throw error;
    }
  }

  /**
   * Create SageMaker model
   */
  private async createModel(config: ModelDeploymentConfig): Promise<void> {
    try {
      const command = new CreateModelCommand({
        ModelName: config.modelName,
        ExecutionRoleArn: SAGEMAKER_ROLE_ARN,
        PrimaryContainer: {
          Image: '763104351884.dkr.ecr.us-east-1.amazonaws.com/huggingface-pytorch-inference:1.13.1-transformers4.26.0-gpu-py39-cu117-ubuntu20.04',
          ModelDataUrl: config.modelArtifactUrl,
          Environment: {
            SAGEMAKER_PROGRAM: 'inference.py',
            SAGEMAKER_SUBMIT_DIRECTORY: '/opt/ml/code',
          },
        },
        Tags: [
          {
            Key: 'Project',
            Value: 'outlook-assistant',
          },
        ],
      });

      await sagemakerClient.send(command);
      console.log(`Created model: ${config.modelName}`);
    } catch (error) {
      if (error instanceof Error && error.name === 'ValidationException' && 
          error.message.includes('already exists')) {
        console.log(`Model ${config.modelName} already exists, skipping creation`);
        return;
      }
      throw error;
    }
  }

  /**
   * Create endpoint configuration
   */
  private async createEndpointConfig(config: ModelDeploymentConfig): Promise<void> {
    try {
      const endpointConfigName = `${config.endpointName}-config-${Date.now()}`;
      
      const command = new CreateEndpointConfigCommand({
        EndpointConfigName: endpointConfigName,
        ProductionVariants: [
          {
            VariantName: config.variantName || 'primary',
            ModelName: config.modelName,
            InitialInstanceCount: config.instanceCount,
            InstanceType: config.instanceType,
            InitialVariantWeight: config.initialWeight || 100,
          },
        ],
        Tags: [
          {
            Key: 'Project',
            Value: 'outlook-assistant',
          },
        ],
      });

      await sagemakerClient.send(command);
      console.log(`Created endpoint config: ${endpointConfigName}`);
    } catch (error) {
      console.error('Create endpoint config error:', error);
      throw error;
    }
  }

  /**
   * Create or update endpoint
   */
  private async createOrUpdateEndpoint(config: ModelDeploymentConfig): Promise<EndpointInfo> {
    const endpointExists = await this.endpointExists(config.endpointName);
    const endpointConfigName = `${config.endpointName}-config-${Date.now()}`;

    if (endpointExists) {
      await this.updateEndpoint(config.endpointName, endpointConfigName);
    } else {
      await this.createEndpoint(config.endpointName, endpointConfigName);
    }

    return await this.getEndpointInfo(config.endpointName);
  }

  /**
   * Check if endpoint exists
   */
  private async endpointExists(endpointName: string): Promise<boolean> {
    try {
      await this.getEndpointInfo(endpointName);
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Create endpoint
   */
  private async createEndpoint(endpointName: string, endpointConfigName: string): Promise<void> {
    try {
      const command = new CreateEndpointCommand({
        EndpointName: endpointName,
        EndpointConfigName: endpointConfigName,
        Tags: [
          {
            Key: 'Project',
            Value: 'outlook-assistant',
          },
        ],
      });

      await sagemakerClient.send(command);
      console.log(`Created endpoint: ${endpointName}`);
    } catch (error) {
      console.error('Create endpoint error:', error);
      throw error;
    }
  }

  /**
   * Update endpoint
   */
  private async updateEndpoint(endpointName: string, endpointConfigName: string): Promise<void> {
    try {
      const command = new UpdateEndpointCommand({
        EndpointName: endpointName,
        EndpointConfigName: endpointConfigName,
      });

      await sagemakerClient.send(command);
      console.log(`Updated endpoint: ${endpointName}`);
    } catch (error) {
      console.error('Update endpoint error:', error);
      throw error;
    }
  }

  /**
   * Wait for endpoint to be in service
   */
  private async waitForEndpointInService(
    endpointName: string,
    maxWaitTime: number = 1200000 // 20 minutes
  ): Promise<void> {
    const startTime = Date.now();
    const pollInterval = 30000; // 30 seconds

    while (Date.now() - startTime < maxWaitTime) {
      try {
        const endpointInfo = await this.getEndpointInfo(endpointName);
        
        if (endpointInfo.endpointStatus === 'InService') {
          console.log(`Endpoint ${endpointName} is now in service`);
          return;
        }
        
        if (endpointInfo.endpointStatus === 'Failed') {
          throw new Error(`Endpoint ${endpointName} failed to deploy`);
        }

        console.log(`Waiting for endpoint ${endpointName} to be in service. Current status: ${endpointInfo.endpointStatus}`);
        await new Promise(resolve => setTimeout(resolve, pollInterval));
      } catch (error) {
        console.error('Error checking endpoint status:', error);
        await new Promise(resolve => setTimeout(resolve, pollInterval));
      }
    }

    throw new Error(`Timeout waiting for endpoint ${endpointName} to be in service`);
  }

  /**
   * Delete model
   */
  private async deleteModel(modelName: string): Promise<void> {
    try {
      const command = new DeleteModelCommand({
        ModelName: modelName,
      });

      await sagemakerClient.send(command);
      console.log(`Deleted model: ${modelName}`);
    } catch (error) {
      console.error('Delete model error:', error);
      throw error;
    }
  }

  /**
   * Send metric to CloudWatch
   */
  private async sendCloudWatchMetric(
    metricName: string,
    value: number,
    unit: string,
    dimensions: Array<{ Name: string; Value: string }>
  ): Promise<void> {
    try {
      const command = new PutMetricDataCommand({
        Namespace: 'OutlookAssistant/ModelDeployment',
        MetricData: [
          {
            MetricName: metricName,
            Value: value,
            Unit: unit,
            Dimensions: dimensions,
            Timestamp: new Date(),
          },
        ],
      });

      await cloudWatchClient.send(command);
    } catch (error) {
      console.error('Send CloudWatch metric error:', error);
      // Don't throw error for metrics - it's not critical
    }
  }
}