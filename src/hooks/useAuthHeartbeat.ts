import { useEffect } from 'react';
import { saveRegisteredLearnerAccount, getRegisteredLearnerAccount } from '../services/learnerService';
import { RegisteredLearnerAccount } from '../types';

export function useAuthHeartbeat() {
  useEffect(() => {
    const checkAuthStatus = async () => {
      try {
        // Check Learner
        const learnerId = sessionStorage.getItem('mongo_quiz_active_learner_session_v2');
        if (learnerId) {
          const res = await fetch(`/api/auth/verify?id=${learnerId}&role=learner&_t=${Date.now()}`);
          if (res.ok) {
            const data = await res.json();
            if (!data.valid) {
              sessionStorage.removeItem('mongo_quiz_active_learner_session_v2');
              alert(`🚨 ACCOUNT ACCESS REVOKED 🚨\n\n${data.message}`);
              window.location.href = '/';
            } else if (data.user) {
              // Real-time synchronization of learner data from Atlas
              const currentLocalAccount = getRegisteredLearnerAccount();
              const newServerAccount: RegisteredLearnerAccount = {
                ...data.user,
                id: data.user._id || data.user.id
              };
              
              if (JSON.stringify(currentLocalAccount) !== JSON.stringify(newServerAccount)) {
                saveRegisteredLearnerAccount(newServerAccount);
              }
            }
          }
        }

      } catch (err) {
        // silently ignore network errors
      }
    };

    // Run immediately on mount
    checkAuthStatus();

    // Poll every 10 seconds
    const intervalId = setInterval(checkAuthStatus, 10000);

    return () => clearInterval(intervalId);
  }, []);
}
