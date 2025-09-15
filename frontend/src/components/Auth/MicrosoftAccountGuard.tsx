import React, { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
  Box,
  Alert,
} from '@mui/material';
import { Microsoft as MicrosoftIcon } from '@mui/icons-material';
import { useAuth } from '../../contexts/AuthContext';

interface MicrosoftAccountGuardProps {
  children: React.ReactNode;
  requireMicrosoft?: boolean;
}

const MicrosoftAccountGuard: React.FC<MicrosoftAccountGuardProps> = ({ 
  children, 
  requireMicrosoft = false 
}) => {
  const { hasMicrosoftAccount, linkMicrosoftAccount } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLinkAccount = async () => {
    setLoading(true);
    setError('');

    try {
      await linkMicrosoftAccount();
    } catch (err: any) {
      setError(err.message || 'Failed to link Microsoft account');
    } finally {
      setLoading(false);
    }
  };

  if (requireMicrosoft && !hasMicrosoftAccount) {
    return (
      <Dialog open={true} maxWidth="sm" fullWidth>
        <DialogTitle>
          <Box display="flex" alignItems="center" gap={2}>
            <MicrosoftIcon color="primary" />
            <Typography variant="h6">Microsoft Account Required</Typography>
          </Box>
        </DialogTitle>
        
        <DialogContent>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          
          <Typography variant="body1" paragraph>
            To access email management features, you need to connect your Microsoft Outlook account.
            This allows the application to:
          </Typography>
          
          <Box component="ul" sx={{ pl: 2 }}>
            <Typography component="li" variant="body2">
              Read and analyze your emails
            </Typography>
            <Typography component="li" variant="body2">
              Create calendar events for deadlines
            </Typography>
            <Typography component="li" variant="body2">
              Send notifications and reminders
            </Typography>
            <Typography component="li" variant="body2">
              Track follow-ups and responses
            </Typography>
          </Box>
          
          <Alert severity="info" sx={{ mt: 2 }}>
            Your email data is processed securely and only the necessary information 
            is stored to provide intelligent email management features.
          </Alert>
        </DialogContent>
        
        <DialogActions>
          <Button
            onClick={handleLinkAccount}
            variant="contained"
            startIcon={<MicrosoftIcon />}
            disabled={loading}
          >
            {loading ? 'Connecting...' : 'Connect Microsoft Account'}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return <>{children}</>;
};

export default MicrosoftAccountGuard;