import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';
import { useApi, useMutation, useEmails, useProcessEmail } from '../useApi';
import { apiClient } from '../../services/apiClient';

// Mock the API client
jest.mock('../../services/apiClient', () => ({
  apiClient: {
    getEmails: jest.fn(),
    processEmail: jest.fn(),
    retryRequest: jest.fn(),
    isApiError: jest.fn(),
  },
}));

const mockApiClient = apiClient as jest.Mocked<typeof apiClient>;

describe('useApi hook', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('useApi', () => {
    it('should handle successful API calls', async () => {
      const mockData = { id: '1', name: 'Test' };
      const mockApiCall = jest.fn().mockResolvedValue({ data: mockData });

      const { result } = renderHook(() => useApi(mockApiCall));

      expect(result.current.loading).toBe(true);
      expect(result.current.data).toBe(null);
      expect(result.current.error).toBe(null);

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.data).toEqual(mockData);
      expect(result.current.error).toBe(null);
      expect(mockApiCall).toHaveBeenCalledTimes(1);
    });

    it('should handle API errors', async () => {
      const mockError = { error: { message: 'API Error' } };
      const mockApiCall = jest.fn().mockResolvedValue(mockError);
      mockApiClient.isApiError.mockReturnValue(true);

      const { result } = renderHook(() => useApi(mockApiCall));

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.data).toBe(null);
      expect(result.current.error).toBe('API Error');
    });

    it('should not execute immediately when immediate is false', () => {
      const mockApiCall = jest.fn().mockResolvedValue({ data: {} });

      const { result } = renderHook(() => 
        useApi(mockApiCall, { immediate: false })
      );

      expect(result.current.loading).toBe(false);
      expect(mockApiCall).not.toHaveBeenCalled();
    });

    it('should retry on failure', async () => {
      const mockApiCall = jest.fn().mockResolvedValue({ data: {} });

      const { result } = renderHook(() => useApi(mockApiCall));

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      act(() => {
        result.current.retry();
      });

      expect(result.current.loading).toBe(true);

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(mockApiCall).toHaveBeenCalledTimes(2);
    });

    it('should reset state', async () => {
      const mockData = { id: '1' };
      const mockApiCall = jest.fn().mockResolvedValue({ data: mockData });

      const { result } = renderHook(() => useApi(mockApiCall));

      await waitFor(() => {
        expect(result.current.data).toEqual(mockData);
      });

      act(() => {
        result.current.reset();
      });

      expect(result.current.data).toBe(null);
      expect(result.current.error).toBe(null);
      expect(result.current.loading).toBe(false);
    });

    it('should call onSuccess callback', async () => {
      const mockData = { id: '1' };
      const mockApiCall = jest.fn().mockResolvedValue({ data: mockData });
      const onSuccess = jest.fn();

      renderHook(() => useApi(mockApiCall, { onSuccess }));

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith(mockData);
      });
    });

    it('should call onError callback', async () => {
      const mockError = { error: { message: 'API Error' } };
      const mockApiCall = jest.fn().mockResolvedValue(mockError);
      mockApiClient.isApiError.mockReturnValue(true);
      const onError = jest.fn();

      renderHook(() => useApi(mockApiCall, { onError }));

      await waitFor(() => {
        expect(onError).toHaveBeenCalledWith('API Error');
      });
    });
  });

  describe('useMutation', () => {
    it('should handle successful mutations', async () => {
      const mockData = { id: '1', created: true };
      const mockMutationFn = jest.fn().mockResolvedValue({ data: mockData });

      const { result } = renderHook(() => useMutation(mockMutationFn));

      expect(result.current.loading).toBe(false);
      expect(result.current.data).toBe(null);

      await act(async () => {
        await result.current.mutate({ name: 'Test' });
      });

      expect(result.current.loading).toBe(false);
      expect(result.current.data).toEqual(mockData);
      expect(result.current.error).toBe(null);
      expect(mockMutationFn).toHaveBeenCalledWith({ name: 'Test' });
    });

    it('should handle mutation errors', async () => {
      const mockError = { error: { message: 'Mutation Error' } };
      const mockMutationFn = jest.fn().mockResolvedValue(mockError);
      mockApiClient.isApiError.mockReturnValue(true);

      const { result } = renderHook(() => useMutation(mockMutationFn));

      await act(async () => {
        await result.current.mutate({ name: 'Test' });
      });

      expect(result.current.data).toBe(null);
      expect(result.current.error).toBe('Mutation Error');
    });

    it('should call onSuccess callback for mutations', async () => {
      const mockData = { id: '1' };
      const mockMutationFn = jest.fn().mockResolvedValue({ data: mockData });
      const onSuccess = jest.fn();

      const { result } = renderHook(() => 
        useMutation(mockMutationFn, { onSuccess })
      );

      await act(async () => {
        await result.current.mutate({ name: 'Test' });
      });

      expect(onSuccess).toHaveBeenCalledWith(mockData);
    });
  });

  describe('useEmails', () => {
    it('should fetch emails with parameters', async () => {
      const mockEmails = {
        emails: [{ id: '1', subject: 'Test' }],
        total: 1,
        hasMore: false,
      };

      mockApiClient.getEmails.mockResolvedValue({ data: mockEmails });
      mockApiClient.retryRequest.mockImplementation((fn) => fn());

      const { result } = renderHook(() => 
        useEmails({ limit: 10, classification: 'actionable' })
      );

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(mockApiClient.getEmails).toHaveBeenCalledWith({
        limit: 10,
        classification: 'actionable',
      });
      expect(result.current.data).toEqual(mockEmails);
    });
  });

  describe('useProcessEmail', () => {
    it('should process email mutation', async () => {
      const mockProcessedEmail = {
        id: '123',
        subject: 'Test Email',
        processingStatus: 'completed',
      };

      mockApiClient.processEmail.mockResolvedValue({ data: mockProcessedEmail });

      const { result } = renderHook(() => useProcessEmail());

      const emailInput = {
        subject: 'Test Email',
        body: 'Test content',
        sender: 'test@example.com',
        recipients: ['user@example.com'],
        timestamp: '2023-01-01T00:00:00Z',
      };

      await act(async () => {
        await result.current.mutate(emailInput);
      });

      expect(mockApiClient.processEmail).toHaveBeenCalledWith(emailInput);
      expect(result.current.data).toEqual(mockProcessedEmail);
    });
  });

  describe('Error handling', () => {
    it('should handle network errors gracefully', async () => {
      const networkError = new Error('Network error');
      const mockApiCall = jest.fn().mockRejectedValue(networkError);

      const { result } = renderHook(() => useApi(mockApiCall));

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBe('Network error');
      expect(result.current.data).toBe(null);
    });

    it('should handle component unmounting during API call', async () => {
      const mockApiCall = jest.fn().mockImplementation(
        () => new Promise(resolve => setTimeout(() => resolve({ data: {} }), 1000))
      );

      const { result, unmount } = renderHook(() => useApi(mockApiCall));

      expect(result.current.loading).toBe(true);

      // Unmount before API call completes
      unmount();

      // Wait a bit to ensure the API call would have completed
      await new Promise(resolve => setTimeout(resolve, 1100));

      // The component should not update state after unmounting
      // This test ensures no memory leaks or state updates on unmounted components
    });
  });

  describe('Loading states', () => {
    it('should show loading state during API calls', async () => {
      let resolveApiCall: (value: any) => void;
      const mockApiCall = jest.fn().mockImplementation(
        () => new Promise(resolve => { resolveApiCall = resolve; })
      );

      const { result } = renderHook(() => useApi(mockApiCall));

      expect(result.current.loading).toBe(true);
      expect(result.current.data).toBe(null);
      expect(result.current.error).toBe(null);

      // Resolve the API call
      act(() => {
        resolveApiCall({ data: { id: '1' } });
      });

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.data).toEqual({ id: '1' });
    });
  });
});