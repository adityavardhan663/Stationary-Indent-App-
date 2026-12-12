import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getUnreadCount, getNotifications } from '../api/notifications';
import { getSecureToken } from '../auth/storage';

const NotificationContext = createContext({
  unreadCount: 0,
  bannerVisible: false,
  bannerMessage: '',
  dismissBanner: () => {},
  refreshUnreadCount: async () => 0
});

const POLL_INTERVAL_MS = 30000;

export function NotificationProvider({ children }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [bannerVisible, setBannerVisible] = useState(false);
  const [bannerMessage, setBannerMessage] = useState('');
  const prevCountRef = useRef(null);
  const appStateRef = useRef(AppState.currentState);
  const bannerTimerRef = useRef(null);

  const dismissBanner = useCallback(() => {
    setBannerVisible(false);
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
  }, []);

  const refreshUnreadCount = useCallback(async ({ showBannerOnIncrease = true } = {}) => {
    try {
      const token = await getSecureToken('authToken');
      if (!token) {
        setUnreadCount(0);
        prevCountRef.current = null;
        return 0;
      }

      const count = await getUnreadCount();
      const prev = prevCountRef.current;

      if (showBannerOnIncrease && prev !== null && count > prev) {
        let previewMsg = `You have ${count} unread notification${count > 1 ? 's' : ''}. Tap to view.`;
        try {
          const latestList = await getNotifications();
          const newest = latestList.find((n) => !n.read && !n.isRead) || latestList[0];
          if (newest?.title || newest?.message) {
            previewMsg = newest.title
              ? `${newest.title}${newest.message ? `: ${newest.message}` : ''}`
              : newest.message;
          }
        } catch (e) {}

        setBannerMessage(previewMsg);
        setBannerVisible(true);
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = setTimeout(() => {
          setBannerVisible(false);
        }, 6000);
      }

      prevCountRef.current = count;
      setUnreadCount(count);
      return count;
    } catch (e) {
      // Fail silently on transient errors during background polling
      return prevCountRef.current || 0;
    }
  }, []);

  useEffect(() => {
    refreshUnreadCount({ showBannerOnIncrease: false });

    const interval = setInterval(() => {
      if (appStateRef.current === 'active') {
        refreshUnreadCount({ showBannerOnIncrease: true });
      }
    }, POLL_INTERVAL_MS);

    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackground = appStateRef.current !== 'active';
      appStateRef.current = nextState;
      if (wasBackground && nextState === 'active') {
        refreshUnreadCount({ showBannerOnIncrease: true });
      }
    });

    return () => {
      clearInterval(interval);
      subscription?.remove();
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, [refreshUnreadCount]);

  return (
    <NotificationContext.Provider
      value={{
        unreadCount,
        bannerVisible,
        bannerMessage,
        dismissBanner,
        refreshUnreadCount
      }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  return useContext(NotificationContext);
}
