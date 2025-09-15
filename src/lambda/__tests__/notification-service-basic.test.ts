// Basic test to verify notification service functionality
describe('Notification Service - Basic Test', () => {
  it('should import without errors', () => {
    expect(() => {
      require('../notification-service');
    }).not.toThrow();
  });

  it('should export handler function', () => {
    const { handler } = require('../notification-service');
    expect(typeof handler).toBe('function');
  });
});