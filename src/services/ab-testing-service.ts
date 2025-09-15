import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { 
  DynamoDBDocumentClient, 
  GetCommand, 
  PutCommand, 
  UpdateCommand,
  QueryCommand,
  ScanCommand 
} from '@aws-sdk/lib-dynamodb';
import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const cloudWatchClient = new CloudWatchClient({ region: process.env.AWS_REGION });

// Environment variables
const AB_TEST_TABLE = process.env.AB_TEST_TABLE_NAME || 'outlook-assistant-ab-tests';
const FEEDBACK_TABLE = process.env.FEEDBACK_TABLE_NAME || 'outlook-assistant-feedback';
const METRICS_TABLE = process.env.METRICS_TABLE_NAME || 'outlook-assistant-metrics';

export interface ABTestConfig {
  testId: string;
  testType: 'classification' | 'summarization' | 'deadline-extraction';
  modelAEndpoint: string;
  modelBEndpoint: string;
  trafficSplit: number; // Percentage for model A (0-100)
  isActive: boolean;
  startDate: string;
  endDate?: string;
  description?: string;
  hypothesis?: string;
  successMetrics: string[];
  minimumSampleSize: number;
}

export interface ABTestMetrics {
  testId: string;
  modelVersion: 'model-a' | 'model-b';
  totalPredictions: number;
  correctPredictions: number;
  accuracy: number;
  averageConfidence: number;
  userFeedbackCount: number;
  positiveFeeback: number;
  negativeFeeback: number;
  averageInferenceTime: number;
  lastUpdated: string;
}

export interface ABTestResult {
  testId: string;
  winner: 'model-a' | 'model-b' | 'inconclusive';
  confidence: number;
  modelAMetrics: ABTestMetrics;
  modelBMetrics: ABTestMetrics;
  statisticalSignificance: boolean;
  pValue?: number;
  effectSize?: number;
  recommendation: string;
}

/**
 * A/B Testing Service for ML model comparison
 */
export class ABTestingService {
  /**
   * Create a new A/B test
   */
  async createABTest(config: ABTestConfig): Promise<void> {
    try {
      // Validate configuration
      this.validateABTestConfig(config);

      // Check if there's already an active test of the same type
      const existingTest = await this.getActiveABTest(config.testType);
      if (existingTest) {
        throw new Error(`Active A/B test already exists for type: ${config.testType}`);
      }

      // Store test configuration
      const command = new PutCommand({
        TableName: AB_TEST_TABLE,
        Item: {
          testType: config.testType,
          ...config,
          createdAt: new Date().toISOString(),
          status: 'active',
        },
      });

      await docClient.send(command);

      // Initialize metrics for both models
      await this.initializeTestMetrics(config.testId, 'model-a');
      await this.initializeTestMetrics(config.testId, 'model-b');

      console.log(`Created A/B test: ${config.testId}`);
    } catch (error) {
      console.error('Create A/B test error:', error);
      throw error;
    }
  }

  /**
   * Get active A/B test for a specific type
   */
  async getActiveABTest(testType: string): Promise<ABTestConfig | null> {
    try {
      const command = new GetCommand({
        TableName: AB_TEST_TABLE,
        Key: { testType },
      });

      const result = await docClient.send(command);
      
      if (!result.Item || !result.Item.isActive) {
        return null;
      }

      // Check if test is still within date range
      const now = new Date().toISOString();
      if (result.Item.endDate && now > result.Item.endDate) {
        // Automatically deactivate expired test
        await this.deactivateABTest(testType);
        return null;
      }

      return result.Item as ABTestConfig;
    } catch (error) {
      console.error('Get active A/B test error:', error);
      return null;
    }
  }

  /**
   * Record A/B test prediction result
   */
  async recordPrediction(
    testId: string,
    modelVersion: 'model-a' | 'model-b',
    prediction: any,
    userId: string,
    emailId: string
  ): Promise<void> {
    try {
      // Update test metrics
      await this.updateTestMetrics(testId, modelVersion, {
        totalPredictions: 1,
        averageConfidence: prediction.confidence,
        averageInferenceTime: prediction.inferenceTime,
      });

      // Store individual prediction for analysis
      const command = new PutCommand({
        TableName: METRICS_TABLE,
        Item: {
          testId,
          predictionId: `${userId}:${emailId}`,
          modelVersion,
          prediction,
          userId,
          emailId,
          timestamp: new Date().toISOString(),
          ttl: Math.floor(Date.now() / 1000) + (90 * 24 * 60 * 60), // 90 days TTL
        },
      });

      await docClient.send(command);

      // Send metrics to CloudWatch
      await this.sendCloudWatchMetrics(testId, modelVersion, prediction);
    } catch (error) {
      console.error('Record prediction error:', error);
      throw error;
    }
  }

  /**
   * Record user feedback for A/B test
   */
  async recordFeedback(
    testId: string,
    modelVersion: 'model-a' | 'model-b',
    feedback: 'correct' | 'incorrect',
    userId: string,
    emailId: string
  ): Promise<void> {
    try {
      const isCorrect = feedback === 'correct';
      const isPositive = feedback === 'correct';

      // Update test metrics
      await this.updateTestMetrics(testId, modelVersion, {
        userFeedbackCount: 1,
        correctPredictions: isCorrect ? 1 : 0,
        positiveFeeback: isPositive ? 1 : 0,
        negativeFeeback: isPositive ? 0 : 1,
      });

      console.log(`Recorded feedback for test ${testId}, model ${modelVersion}: ${feedback}`);
    } catch (error) {
      console.error('Record feedback error:', error);
      throw error;
    }
  }

  /**
   * Analyze A/B test results
   */
  async analyzeABTestResults(testId: string): Promise<ABTestResult> {
    try {
      // Get metrics for both models
      const modelAMetrics = await this.getTestMetrics(testId, 'model-a');
      const modelBMetrics = await this.getTestMetrics(testId, 'model-b');

      if (!modelAMetrics || !modelBMetrics) {
        throw new Error(`Metrics not found for test: ${testId}`);
      }

      // Calculate statistical significance
      const { isSignificant, pValue, effectSize } = this.calculateStatisticalSignificance(
        modelAMetrics,
        modelBMetrics
      );

      // Determine winner
      let winner: 'model-a' | 'model-b' | 'inconclusive' = 'inconclusive';
      let confidence = 0;

      if (isSignificant) {
        if (modelAMetrics.accuracy > modelBMetrics.accuracy) {
          winner = 'model-a';
          confidence = (modelAMetrics.accuracy - modelBMetrics.accuracy) / modelBMetrics.accuracy;
        } else if (modelBMetrics.accuracy > modelAMetrics.accuracy) {
          winner = 'model-b';
          confidence = (modelBMetrics.accuracy - modelAMetrics.accuracy) / modelAMetrics.accuracy;
        }
      }

      // Generate recommendation
      const recommendation = this.generateRecommendation(
        winner,
        confidence,
        isSignificant,
        modelAMetrics,
        modelBMetrics
      );

      return {
        testId,
        winner,
        confidence: Math.round(confidence * 100) / 100,
        modelAMetrics,
        modelBMetrics,
        statisticalSignificance: isSignificant,
        pValue,
        effectSize,
        recommendation,
      };
    } catch (error) {
      console.error('Analyze A/B test results error:', error);
      throw error;
    }
  }

  /**
   * Deactivate A/B test
   */
  async deactivateABTest(testType: string): Promise<void> {
    try {
      const command = new UpdateCommand({
        TableName: AB_TEST_TABLE,
        Key: { testType },
        UpdateExpression: 'SET isActive = :isActive, endDate = :endDate',
        ExpressionAttributeValues: {
          ':isActive': false,
          ':endDate': new Date().toISOString(),
        },
      });

      await docClient.send(command);
      console.log(`Deactivated A/B test for type: ${testType}`);
    } catch (error) {
      console.error('Deactivate A/B test error:', error);
      throw error;
    }
  }

  /**
   * Get all A/B tests
   */
  async getAllABTests(): Promise<ABTestConfig[]> {
    try {
      const command = new ScanCommand({
        TableName: AB_TEST_TABLE,
      });

      const result = await docClient.send(command);
      return (result.Items || []) as ABTestConfig[];
    } catch (error) {
      console.error('Get all A/B tests error:', error);
      throw error;
    }
  }

  /**
   * Validate A/B test configuration
   */
  private validateABTestConfig(config: ABTestConfig): void {
    if (!config.testId || !config.modelAEndpoint || !config.modelBEndpoint) {
      throw new Error('testId, modelAEndpoint, and modelBEndpoint are required');
    }

    if (config.trafficSplit < 0 || config.trafficSplit > 100) {
      throw new Error('trafficSplit must be between 0 and 100');
    }

    if (config.minimumSampleSize < 10) {
      throw new Error('minimumSampleSize must be at least 10');
    }

    if (config.endDate && config.endDate <= config.startDate) {
      throw new Error('endDate must be after startDate');
    }
  }

  /**
   * Initialize test metrics for a model
   */
  private async initializeTestMetrics(testId: string, modelVersion: 'model-a' | 'model-b'): Promise<void> {
    try {
      const command = new PutCommand({
        TableName: METRICS_TABLE,
        Item: {
          testId,
          modelVersion,
          totalPredictions: 0,
          correctPredictions: 0,
          accuracy: 0,
          averageConfidence: 0,
          userFeedbackCount: 0,
          positiveFeeback: 0,
          negativeFeeback: 0,
          averageInferenceTime: 0,
          lastUpdated: new Date().toISOString(),
        },
      });

      await docClient.send(command);
    } catch (error) {
      console.error('Initialize test metrics error:', error);
      throw error;
    }
  }

  /**
   * Update test metrics
   */
  private async updateTestMetrics(
    testId: string,
    modelVersion: 'model-a' | 'model-b',
    updates: Partial<ABTestMetrics>
  ): Promise<void> {
    try {
      // Get current metrics
      const current = await this.getTestMetrics(testId, modelVersion);
      if (!current) {
        throw new Error(`Metrics not found for test ${testId}, model ${modelVersion}`);
      }

      // Calculate new values
      const newTotalPredictions = current.totalPredictions + (updates.totalPredictions || 0);
      const newCorrectPredictions = current.correctPredictions + (updates.correctPredictions || 0);
      const newUserFeedbackCount = current.userFeedbackCount + (updates.userFeedbackCount || 0);
      const newPositiveFeeback = current.positiveFeeback + (updates.positiveFeeback || 0);
      const newNegativeFeeback = current.negativeFeeback + (updates.negativeFeeback || 0);

      // Calculate running averages
      const newAverageConfidence = newTotalPredictions > 0 
        ? ((current.averageConfidence * current.totalPredictions) + (updates.averageConfidence || 0)) / newTotalPredictions
        : 0;

      const newAverageInferenceTime = newTotalPredictions > 0
        ? ((current.averageInferenceTime * current.totalPredictions) + (updates.averageInferenceTime || 0)) / newTotalPredictions
        : 0;

      const newAccuracy = newUserFeedbackCount > 0 ? newCorrectPredictions / newUserFeedbackCount : 0;

      // Update metrics
      const command = new UpdateCommand({
        TableName: METRICS_TABLE,
        Key: { testId, modelVersion },
        UpdateExpression: `
          SET totalPredictions = :totalPredictions,
              correctPredictions = :correctPredictions,
              accuracy = :accuracy,
              averageConfidence = :averageConfidence,
              userFeedbackCount = :userFeedbackCount,
              positiveFeeback = :positiveFeeback,
              negativeFeeback = :negativeFeeback,
              averageInferenceTime = :averageInferenceTime,
              lastUpdated = :lastUpdated
        `,
        ExpressionAttributeValues: {
          ':totalPredictions': newTotalPredictions,
          ':correctPredictions': newCorrectPredictions,
          ':accuracy': newAccuracy,
          ':averageConfidence': newAverageConfidence,
          ':userFeedbackCount': newUserFeedbackCount,
          ':positiveFeeback': newPositiveFeeback,
          ':negativeFeeback': newNegativeFeeback,
          ':averageInferenceTime': newAverageInferenceTime,
          ':lastUpdated': new Date().toISOString(),
        },
      });

      await docClient.send(command);
    } catch (error) {
      console.error('Update test metrics error:', error);
      throw error;
    }
  }

  /**
   * Get test metrics for a specific model
   */
  private async getTestMetrics(testId: string, modelVersion: 'model-a' | 'model-b'): Promise<ABTestMetrics | null> {
    try {
      const command = new GetCommand({
        TableName: METRICS_TABLE,
        Key: { testId, modelVersion },
      });

      const result = await docClient.send(command);
      return result.Item as ABTestMetrics || null;
    } catch (error) {
      console.error('Get test metrics error:', error);
      return null;
    }
  }

  /**
   * Calculate statistical significance using two-proportion z-test
   */
  private calculateStatisticalSignificance(
    modelAMetrics: ABTestMetrics,
    modelBMetrics: ABTestMetrics
  ): { isSignificant: boolean; pValue?: number; effectSize?: number } {
    const n1 = modelAMetrics.userFeedbackCount;
    const n2 = modelBMetrics.userFeedbackCount;
    const x1 = modelAMetrics.correctPredictions;
    const x2 = modelBMetrics.correctPredictions;

    // Need minimum sample size for statistical analysis
    if (n1 < 30 || n2 < 30) {
      return { isSignificant: false };
    }

    const p1 = x1 / n1;
    const p2 = x2 / n2;
    const pPooled = (x1 + x2) / (n1 + n2);
    
    // Calculate z-score
    const standardError = Math.sqrt(pPooled * (1 - pPooled) * (1/n1 + 1/n2));
    const zScore = Math.abs(p1 - p2) / standardError;
    
    // Calculate p-value (two-tailed test)
    const pValue = 2 * (1 - this.normalCDF(Math.abs(zScore)));
    
    // Calculate effect size (Cohen's h)
    const effectSize = 2 * (Math.asin(Math.sqrt(p1)) - Math.asin(Math.sqrt(p2)));
    
    return {
      isSignificant: pValue < 0.05,
      pValue: Math.round(pValue * 1000) / 1000,
      effectSize: Math.round(Math.abs(effectSize) * 1000) / 1000,
    };
  }

  /**
   * Normal cumulative distribution function approximation
   */
  private normalCDF(x: number): number {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989423 * Math.exp(-x * x / 2);
    const prob = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - prob : prob;
  }

  /**
   * Generate recommendation based on test results
   */
  private generateRecommendation(
    winner: 'model-a' | 'model-b' | 'inconclusive',
    confidence: number,
    isSignificant: boolean,
    modelAMetrics: ABTestMetrics,
    modelBMetrics: ABTestMetrics
  ): string {
    if (!isSignificant) {
      return 'No statistically significant difference found. Consider running the test longer or with more traffic.';
    }

    if (winner === 'inconclusive') {
      return 'Results are inconclusive. Both models perform similarly.';
    }

    const winnerMetrics = winner === 'model-a' ? modelAMetrics : modelBMetrics;
    const loserMetrics = winner === 'model-a' ? modelBMetrics : modelAMetrics;

    const improvementPercent = Math.round(confidence * 100);
    
    let recommendation = `${winner.toUpperCase()} is the winner with ${improvementPercent}% improvement in accuracy. `;
    
    if (confidence > 0.1) {
      recommendation += 'Strong recommendation to deploy this model to production.';
    } else if (confidence > 0.05) {
      recommendation += 'Moderate improvement. Consider deploying if other metrics also favor this model.';
    } else {
      recommendation += 'Small improvement. Evaluate other factors like inference time and cost.';
    }

    // Add additional insights
    if (winnerMetrics.averageInferenceTime > loserMetrics.averageInferenceTime * 1.5) {
      recommendation += ' Note: Winner has significantly higher inference time.';
    }

    if (winnerMetrics.averageConfidence > loserMetrics.averageConfidence + 0.1) {
      recommendation += ' Winner also shows higher prediction confidence.';
    }

    return recommendation;
  }

  /**
   * Send metrics to CloudWatch
   */
  private async sendCloudWatchMetrics(
    testId: string,
    modelVersion: 'model-a' | 'model-b',
    prediction: any
  ): Promise<void> {
    try {
      const command = new PutMetricDataCommand({
        Namespace: 'OutlookAssistant/ABTesting',
        MetricData: [
          {
            MetricName: 'PredictionConfidence',
            Dimensions: [
              { Name: 'TestId', Value: testId },
              { Name: 'ModelVersion', Value: modelVersion },
            ],
            Value: prediction.confidence,
            Unit: 'None',
            Timestamp: new Date(),
          },
          {
            MetricName: 'InferenceTime',
            Dimensions: [
              { Name: 'TestId', Value: testId },
              { Name: 'ModelVersion', Value: modelVersion },
            ],
            Value: prediction.inferenceTime,
            Unit: 'Milliseconds',
            Timestamp: new Date(),
          },
        ],
      });

      await cloudWatchClient.send(command);
    } catch (error) {
      console.error('Send CloudWatch metrics error:', error);
      // Don't throw error for metrics - it's not critical
    }
  }
}