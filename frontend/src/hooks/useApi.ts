import { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient, ApiClient, ApiResponse } from '../services/apiClient';

export interface UseApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
  reset: () => void;
}

export interface UseApiOptions {
  immediate?: boolean;
  retries?: number;
  retryDelay?: number;
  onSuccess?: (data: any) => void;
  onError?: (error: string) => void;
}

export function useApi<T>(
  apiCall: () => Promise<ApiResponse<T>>,
  options: UseApiOptions = {}
): UseApiState<T> {
  const {
    immediate = true,
    retries = 3,
    retryDelay = 1000,
    onSuccess,
    onError,
  } = options;

  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const retryCountRef = useRef(0);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const execute = useCallback(async () => {
    if (!mountedRef.current) return;

    setLoading(true);
    setError(null);

    try {
      const response = await apiClient.retryRequest(apiCall, retries, retryDelay);

      if (!mountedRef.current) return;

      if (ApiClient.isApiError(response)) {
        setError(response.error.message);
        onError?.(response.error.message);
      } else {
        setData(response.data || null);
        onSuccess?.(response.data);
        retryCountRef.current = 0;
      }
    } catch (err: any) {
      if (!mountedRef.current) return;
      
      const errorMessage = err.message || 'An unexpected error occurred';
      setError(errorMessage);
      onError?.(errorMessage);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [apiCall, retries, retryDelay, onSuccess, onError]);

  const retry = useCallback(() => {
    retryCountRef.current += 1;
    execute();
  }, [execute]);

  const reset = useCallback(() => {
    setData(null);
    setError(null);
    setLoading(false);
    retryCountRef.current = 0;
  }, []);

  useEffect(() => {
    if (immediate) {
      execute();
    }
  }, [execute, immediate]);

  return {
    data,
    loading,
    error,
    retry,
    reset,
  };
}

// Specialized hooks for common API operations
export function useEmails(params?: {
  limit?: number;
  offset?: number;
  classification?: 'actionable' | 'non-actionable';
}) {
  return useApi(() => apiClient.getEmails(params));
}

export function useEmail(emailId: string, enabled: boolean = true) {
  return useApi(
    () => apiClient.getEmail(emailId),
    { immediate: enabled && !!emailId }
  );
}

export function useNotifications(unread?: boolean) {
  return useApi(() => apiClient.getNotifications(unread));
}

export function useNotificationPreferences() {
  return useApi(() => apiClient.getNotificationPreferences());
}

export function useUserProfile() {
  return useApi(() => apiClient.getUserProfile());
}

export function useDeadlines(params?: { upcoming?: boolean; days?: number }) {
  return useApi(() => apiClient.getDeadlines(params));
}

export function useFollowUps(status?: 'pending' | 'reminded' | 'resolved') {
  return useApi(() => apiClient.getFollowUps(status));
}

// Hook for mutations (POST, PUT, DELETE operations)
export interface UseMutationState<T, P> {
  data: T | null;
  loading: boolean;
  error: string | null;
  mutate: (params: P) => Promise<void>;
  reset: () => void;
}

export function useMutation<T, P>(
  mutationFn: (params: P) => Promise<ApiResponse<T>>,
  options: {
    onSuccess?: (data: T) => void;
    onError?: (error: string) => void;
  } = {}
): UseMutationState<T, P> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const mutate = useCallback(async (params: P) => {
    if (!mountedRef.current) return;

    setLoading(true);
    setError(null);

    try {
      const response = await mutationFn(params);

      if (!mountedRef.current) return;

      if (ApiClient.isApiError(response)) {
        setError(response.error.message);
        options.onError?.(response.error.message);
      } else {
        setData(response.data || null);
        options.onSuccess?.(response.data!);
      }
    } catch (err: any) {
      if (!mountedRef.current) return;
      
      const errorMessage = err.message || 'An unexpected error occurred';
      setError(errorMessage);
      options.onError?.(errorMessage);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [mutationFn, options]);

  const reset = useCallback(() => {
    setData(null);
    setError(null);
    setLoading(false);
  }, []);

  return {
    data,
    loading,
    error,
    mutate,
    reset,
  };
}

// Specialized mutation hooks
export function useProcessEmail() {
  return useMutation(apiClient.processEmail.bind(apiClient));
}

export function useClassifyContent() {
  return useMutation(
    ({ content, subject }: { content: string; subject?: string }) =>
      apiClient.classifyContent(content, subject)
  );
}

export function useSummarizeContent() {
  return useMutation(
    ({ content, maxLength }: { content: string; maxLength?: number }) =>
      apiClient.summarizeContent(content, maxLength)
  );
}

export function useUpdateNotificationPreferences() {
  return useMutation(apiClient.updateNotificationPreferences.bind(apiClient));
}

export function useUpdateUserProfile() {
  return useMutation(apiClient.updateUserProfile.bind(apiClient));
}

export function useSendNotification() {
  return useMutation(apiClient.sendNotification.bind(apiClient));
}

export function useProcessAttachment() {
  return useMutation(
    ({ file, emailId }: { file: File; emailId?: string }) =>
      apiClient.processAttachment(file, emailId)
  );
}

// Hook for paginated data
export interface UsePaginatedApiState<T> extends UseApiState<T[]> {
  hasMore: boolean;
  loadMore: () => void;
  refresh: () => void;
}

export function usePaginatedApi<T>(
  apiCall: (offset: number, limit: number) => Promise<ApiResponse<{ items: T[]; total: number; hasMore: boolean }>>,
  limit: number = 20
): UsePaginatedApiState<T> {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [offset, setOffset] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async (currentOffset: number, append: boolean = false) => {
    if (!mountedRef.current) return;

    setLoading(true);
    setError(null);

    try {
      const response = await apiCall(currentOffset, limit);

      if (!mountedRef.current) return;

      if (ApiClient.isApiError(response)) {
        setError(response.error.message);
      } else {
        const { items, hasMore: responseHasMore } = response.data!;
        
        if (append) {
          setData(prev => [...prev, ...items]);
        } else {
          setData(items);
        }
        
        setHasMore(responseHasMore);
        setOffset(currentOffset + items.length);
      }
    } catch (err: any) {
      if (!mountedRef.current) return;
      
      const errorMessage = err.message || 'An unexpected error occurred';
      setError(errorMessage);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [apiCall, limit]);

  const loadMore = useCallback(() => {
    if (!loading && hasMore) {
      loadData(offset, true);
    }
  }, [loadData, loading, hasMore, offset]);

  const refresh = useCallback(() => {
    setOffset(0);
    loadData(0, false);
  }, [loadData]);

  const retry = useCallback(() => {
    loadData(0, false);
  }, [loadData]);

  const reset = useCallback(() => {
    setData([]);
    setError(null);
    setLoading(false);
    setHasMore(true);
    setOffset(0);
  }, []);

  useEffect(() => {
    loadData(0, false);
  }, [loadData]);

  return {
    data,
    loading,
    error,
    hasMore,
    loadMore,
    refresh,
    retry,
    reset,
  };
}