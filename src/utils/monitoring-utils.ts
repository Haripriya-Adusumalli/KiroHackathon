import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

export interface MetricData {
  metricName: string;
  namespace: string;
  value: number;
  unit?: string;
  dimensions?: Record<string, string>;
  timestamp?: Date;
}

export interface LogContext {
  requestId?: string;
  userId?: string;
  emailId?: string;
  functionName?: string;
  traceId?: string;
}

export class MonitoringUtils {
  private static cloudWatch = new CloudWatchClient({});
  private static isEnabled = process.env.ENABLE_MONITORING === 'true';

  /**
   * Log structured application events
   */
  static logEvent(
    level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR',
    message: string,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    if (!this.isEnabled) return;

    const logEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...context,
      metadata,
      traceId: process.env._X_AMZN_TRACE_ID,
    };

    console.log(JSON.stringify(logEntry));
  }

  /**
   * Log business metrics
   */
  static logBusinessMetric(
    metricName: string,
    value: number,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', `BUSINESS_METRIC: ${metricName}`, context, {
      metricName,
      metricValue: value,
      ...metadata,
    });
  }

  /**
   * Log performance metrics
   */
  static logPerformanceMetric(
    operation: string,
    durationMs: number,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', `PERFORMANCE_METRIC: ${operation}`, context, {
      operation,
      durationMs,
      ...metadata,
    });

    // Also send to CloudWatch if enabled
    if (process.env.ENABLE_CLOUDWATCH_METRICS === 'true') {
      this.putMetric({
        metricName: `${operation}Duration`,
        namespace: 'OutlookAssistant/Performance',
        value: durationMs,
        unit: 'Milliseconds',
        dimensions: {
          FunctionName: context?.functionName || 'unknown',
        },
      });
    }
  }

  /**
   * Log security events
   */
  static logSecurityEvent(
    eventType: string,
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL',
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('WARN', `SECURITY_EVENT: ${eventType}`, context, {
      eventType,
      severity,
      ...metadata,
    });
  }

  /**
   * Log email processing events
   */
  static logEmailProcessing(
    stage: 'RECEIVED' | 'CLASSIFIED' | 'SUMMARIZED' | 'PROCESSED' | 'ERROR',
    emailId: string,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', `EMAIL_PROCESSING: ${stage}`, { ...context, emailId }, metadata);

    // Track email processing metrics
    if (stage === 'PROCESSED') {
      this.logBusinessMetric('EmailsProcessed', 1, { ...context, emailId });
    }
  }

  /**
   * Log classification results
   */
  static logClassificationResult(
    emailId: string,
    isActionable: boolean,
    confidence: number,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', 'CLASSIFICATION_RESULT', { ...context, emailId }, {
      isActionable,
      confidence,
      ...metadata,
    });

    this.logBusinessMetric('ClassificationAccuracy', confidence, { ...context, emailId });
  }

  /**
   * Log summarization results
   */
  static logSummarizationResult(
    emailId: string,
    originalLength: number,
    summaryLength: number,
    durationMs: number,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', 'SUMMARIZATION_COMPLETE', { ...context, emailId }, {
      originalLength,
      summaryLength,
      compressionRatio: originalLength / summaryLength,
      durationMs,
      ...metadata,
    });

    this.logPerformanceMetric('Summarization', durationMs, { ...context, emailId });
  }

  /**
   * Log deadline extraction results
   */
  static logDeadlineExtraction(
    emailId: string,
    deadlinesFound: number,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', 'DEADLINE_EXTRACTED', { ...context, emailId }, {
      deadlinesFound,
      ...metadata,
    });

    if (deadlinesFound > 0) {
      this.logBusinessMetric('DeadlineExtractions', deadlinesFound, { ...context, emailId });
    }
  }

  /**
   * Log follow-up reminder events
   */
  static logFollowUpReminder(
    emailId: string,
    reminderType: 'INTERNAL' | 'EXTERNAL',
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('INFO', 'FOLLOWUP_REMINDER_SENT', { ...context, emailId }, {
      reminderType,
      ...metadata,
    });

    this.logBusinessMetric('FollowUpReminders', 1, { ...context, emailId });
  }

  /**
   * Log authentication events
   */
  static logAuthenticationEvent(
    eventType: 'LOGIN_SUCCESS' | 'LOGIN_FAILED' | 'TOKEN_REFRESH' | 'LOGOUT',
    userId?: string,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    const level = eventType === 'LOGIN_FAILED' ? 'ERROR' : 'INFO';
    this.logEvent(level, `AUTH_EVENT: ${eventType}`, { ...context, userId }, metadata);

    if (eventType === 'LOGIN_FAILED') {
      this.logSecurityEvent('AuthenticationFailure', 'MEDIUM', { ...context, userId }, metadata);
    }
  }

  /**
   * Log API rate limiting events
   */
  static logRateLimitEvent(
    endpoint: string,
    userId?: string,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('WARN', 'RATE_LIMIT_EXCEEDED', { ...context, userId }, {
      endpoint,
      ...metadata,
    });

    this.logSecurityEvent('RateLimitExceeded', 'LOW', { ...context, userId }, { endpoint });
  }

  /**
   * Log error events with stack traces
   */
  static logError(
    error: Error,
    operation: string,
    context?: LogContext,
    metadata?: Record<string, any>
  ): void {
    this.logEvent('ERROR', `ERROR_IN_${operation}`, context, {
      errorMessage: error.message,
      errorStack: error.stack,
      operation,
      ...metadata,
    });
  }

  /**
   * Send custom metric to CloudWatch
   */
  static async putMetric(metricData: MetricData): Promise<void> {
    if (!this.isEnabled) return;

    try {
      const command = new PutMetricDataCommand({
        Namespace: metricData.namespace,
        MetricData: [
          {
            MetricName: metricData.metricName,
            Value: metricData.value,
            Unit: (metricData.unit as any) || 'Count',
            Timestamp: metricData.timestamp || new Date(),
            Dimensions: metricData.dimensions
              ? Object.entries(metricData.dimensions).map(([Name, Value]) => ({ Name, Value }))
              : undefined,
          },
        ],
      });

      await this.cloudWatch.send(command);
    } catch (error) {
      console.error('Failed to send metric to CloudWatch:', error);
    }
  }

  /**
   * Create a performance timer
   */
  static createTimer(operation: string, context?: LogContext) {
    const startTime = Date.now();

    return {
      end: (metadata?: Record<string, any>) => {
        const duration = Date.now() - startTime;
        this.logPerformanceMetric(operation, duration, context, metadata);
        return duration;
      },
    };
  }

  /**
   * Wrap a function with performance monitoring
   */
  static withPerformanceMonitoring<T extends (...args: any[]) => any>(
    fn: T,
    operation: string,
    context?: LogContext
  ): T {
    return ((...args: any[]) => {
      const timer = this.createTimer(operation, context);
      
      try {
        const result = fn(...args);
        
        // Handle async functions
        if (result && typeof result.then === 'function') {
          return result
            .then((value: any) => {
              timer.end({ success: true });
              return value;
            })
            .catch((error: any) => {
              timer.end({ success: false, error: error.message });
              throw error;
            });
        }
        
        // Handle sync functions
        timer.end({ success: true });
        return result;
      } catch (error) {
        timer.end({ success: false, error: (error as Error).message });
        throw error;
      }
    }) as T;
  }

  /**
   * Get monitoring context from Lambda event
   */
  static getContextFromEvent(event: any): LogContext {
    return {
      requestId: event.requestContext?.requestId,
      userId: event.requestContext?.authorizer?.userId,
      traceId: process.env._X_AMZN_TRACE_ID,
      functionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
    };
  }

  /**
   * Initialize monitoring for a Lambda function
   */
  static initializeLambdaMonitoring(functionName: string): void {
    // Set up global error handler
    process.on('uncaughtException', (error) => {
      this.logError(error, 'UNCAUGHT_EXCEPTION', { functionName });
    });

    process.on('unhandledRejection', (reason, promise) => {
      this.logError(
        new Error(`Unhandled rejection: ${reason}`),
        'UNHANDLED_REJECTION',
        { functionName }
      );
    });

    // Log function initialization
    this.logEvent('INFO', 'LAMBDA_INITIALIZED', { functionName });
  }
}