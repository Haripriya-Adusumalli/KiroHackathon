import React from 'react';
import {
  Box,
  CircularProgress,
  Typography,
  Skeleton,
  Stack,
  Paper,
} from '@mui/material';

interface LoadingStateProps {
  variant?: 'spinner' | 'skeleton' | 'inline';
  message?: string;
  size?: 'small' | 'medium' | 'large';
  fullScreen?: boolean;
  skeletonLines?: number;
}

const LoadingState: React.FC<LoadingStateProps> = ({
  variant = 'spinner',
  message = 'Loading...',
  size = 'medium',
  fullScreen = false,
  skeletonLines = 3,
}) => {
  const getSpinnerSize = () => {
    switch (size) {
      case 'small':
        return 24;
      case 'large':
        return 64;
      default:
        return 40;
    }
  };

  const renderSpinner = () => (
    <Stack spacing={2} alignItems="center">
      <CircularProgress size={getSpinnerSize()} />
      {message && (
        <Typography variant="body2" color="text.secondary">
          {message}
        </Typography>
      )}
    </Stack>
  );

  const renderSkeleton = () => (
    <Stack spacing={1}>
      {Array.from({ length: skeletonLines }, (_, index) => (
        <Skeleton
          key={index}
          variant="text"
          height={size === 'small' ? 20 : size === 'large' ? 32 : 24}
          width={index === skeletonLines - 1 ? '60%' : '100%'}
        />
      ))}
    </Stack>
  );

  const renderInline = () => (
    <Box display="flex" alignItems="center" gap={1}>
      <CircularProgress size={16} />
      <Typography variant="body2" color="text.secondary">
        {message}
      </Typography>
    </Box>
  );

  const getContent = () => {
    switch (variant) {
      case 'skeleton':
        return renderSkeleton();
      case 'inline':
        return renderInline();
      default:
        return renderSpinner();
    }
  };

  if (fullScreen) {
    return (
      <Box
        position="fixed"
        top={0}
        left={0}
        right={0}
        bottom={0}
        display="flex"
        justifyContent="center"
        alignItems="center"
        bgcolor="rgba(255, 255, 255, 0.8)"
        zIndex={9999}
      >
        {renderSpinner()}
      </Box>
    );
  }

  if (variant === 'inline') {
    return <>{getContent()}</>;
  }

  return (
    <Box
      display="flex"
      justifyContent="center"
      alignItems="center"
      p={3}
      minHeight={variant === 'skeleton' ? 'auto' : '200px'}
    >
      {getContent()}
    </Box>
  );
};

// Skeleton variants for specific components
export const EmailListSkeleton: React.FC = () => (
  <Stack spacing={2}>
    {Array.from({ length: 5 }, (_, index) => (
      <Paper key={index} sx={{ p: 2 }}>
        <Stack spacing={1}>
          <Skeleton variant="text" height={24} width="70%" />
          <Skeleton variant="text" height={20} width="40%" />
          <Skeleton variant="text" height={16} width="90%" />
          <Skeleton variant="text" height={16} width="60%" />
        </Stack>
      </Paper>
    ))}
  </Stack>
);

export const DashboardSkeleton: React.FC = () => (
  <Stack spacing={3}>
    <Skeleton variant="rectangular" height={120} />
    <Stack direction="row" spacing={2}>
      <Skeleton variant="rectangular" height={200} sx={{ flex: 1 }} />
      <Skeleton variant="rectangular" height={200} sx={{ flex: 1 }} />
    </Stack>
    <Skeleton variant="rectangular" height={300} />
  </Stack>
);

export const EmailDetailSkeleton: React.FC = () => (
  <Stack spacing={2}>
    <Skeleton variant="text" height={32} width="80%" />
    <Skeleton variant="text" height={20} width="50%" />
    <Skeleton variant="rectangular" height={2} />
    <Stack spacing={1}>
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton
          key={index}
          variant="text"
          height={18}
          width={index % 3 === 0 ? '90%' : index % 2 === 0 ? '75%' : '100%'}
        />
      ))}
    </Stack>
  </Stack>
);

export default LoadingState;