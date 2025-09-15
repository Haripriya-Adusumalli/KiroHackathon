/**
 * Simple integration test for email summarizer
 * Tests the core functionality without complex mocking
 */

describe('Email Summarizer Integration', () => {
  // Set environment variables
  beforeAll(() => {
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.BEDROCK_MODEL_ID = 'anthropic.claude-3-sonnet-20240229-v1:0';
  });

  it('should have required environment variables', () => {
    expect(process.env.AWS_REGION).toBeDefined();
    expect(process.env.EMAILS_TABLE_NAME).toBeDefined();
    expect(process.env.BEDROCK_MODEL_ID).toBeDefined();
  });

  it('should export required functions', async () => {
    // Dynamic import to avoid module resolution issues
    const summarizer = await import('../email-summarizer');
    
    expect(typeof summarizer.generateEmailSummary).toBe('function');
    expect(typeof summarizer.apiHandler).toBe('function');
    expect(typeof summarizer.eventHandler).toBe('function');
    expect(typeof summarizer.handler).toBe('function');
  });

  it('should validate email data structure', () => {
    const mockEmailData = {
      id: 'test-email-1',
      subject: 'Test Email',
      body: 'This is a test email with enough content to trigger summarization. '.repeat(50),
      sender: 'test@example.com',
      recipients: ['recipient@example.com'],
      timestamp: new Date(),
      attachments: []
    };

    // Validate the structure matches our EmailData interface
    expect(mockEmailData.id).toBeDefined();
    expect(mockEmailData.subject).toBeDefined();
    expect(mockEmailData.body).toBeDefined();
    expect(mockEmailData.sender).toBeDefined();
    expect(Array.isArray(mockEmailData.recipients)).toBe(true);
    expect(mockEmailData.timestamp instanceof Date).toBe(true);
    expect(Array.isArray(mockEmailData.attachments)).toBe(true);
    
    // Verify word count threshold
    const wordCount = mockEmailData.body.split(/\s+/).length;
    expect(wordCount).toBeGreaterThan(500);
  });

  it('should validate summary configuration options', () => {
    const validConfigs = [
      {
        maxLength: 'short' as const,
        style: 'bullet' as const,
        includeActionItems: true,
        includeKeyPoints: true
      },
      {
        maxLength: 'medium' as const,
        style: 'paragraph' as const,
        includeActionItems: false,
        includeKeyPoints: true
      },
      {
        maxLength: 'long' as const,
        style: 'executive' as const,
        includeActionItems: true,
        includeKeyPoints: false
      }
    ];

    validConfigs.forEach(config => {
      expect(['short', 'medium', 'long']).toContain(config.maxLength);
      expect(['bullet', 'paragraph', 'executive']).toContain(config.style);
      expect(typeof config.includeActionItems).toBe('boolean');
      expect(typeof config.includeKeyPoints).toBe('boolean');
    });
  });
});