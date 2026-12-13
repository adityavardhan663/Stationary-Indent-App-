
import axios from 'axios';
import { Platform } from 'react-native';
import { router } from 'expo-router';
import { getSecureToken } from '../auth/storage';
import { clearSession, markMustChangePasswordRequired } from '../auth/session';

// Your laptop's IP can be configured through EXPO_PUBLIC_DEV_IP.
// The fallback is your previously configured laptop IP.
import Constants from 'expo-constants';

function getDevHost() {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.expoGoConfig?.debuggerHost ||
    null;
  return hostUri ? hostUri.split(':')[0] : null;
}

// Priority: full URL override > auto-detected Metro host > .env IP > localhost
export const LOCAL_DEV_IP = getDevHost() || process.env.EXPO_PUBLIC_DEV_IP || 'localhost';
// Backend API URL
export const API_BASE_URL =
  Platform.OS === 'web'
    ? 'http://localhost:5000/api'
    : `http://${LOCAL_DEV_IP}:5000/api`;

const client = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
});

client.interceptors.request.use(
  async (config) => {
    const token = await getSecureToken('authToken');

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    } else if (config.headers?.Authorization) {
      delete config.headers.Authorization;
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

let isRedirectingToLogin = false;
let isRedirectingToChangePassword = false;

client.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    const url = error.config?.url || '';

    if (status === 401) {
      const isLoginRequest = url.includes('/auth/login');

      if (!isLoginRequest && !isRedirectingToLogin) {
        isRedirectingToLogin = true;

        try {
          await clearSession();
        } catch (e) {
          // Ignore storage delete errors
        }

        try {
          if (router.canDismiss?.()) {
            router.dismissAll();
          }
          router.replace('/login');
        } catch (e) {
          // Ignore navigation errors
        } finally {
          setTimeout(() => {
            isRedirectingToLogin = false;
          }, 1000);
        }
      }
    } else if (status === 403 && code === 'MUST_CHANGE_PASSWORD') {
      const isAllowedFlow =
        url.includes('/auth/change-password') ||
        url.includes('/change-password') ||
        url.includes('/auth/logout') ||
        url.includes('/logout');

      if (!isAllowedFlow && !isRedirectingToChangePassword) {
        isRedirectingToChangePassword = true;

        try {
          await markMustChangePasswordRequired();
        } catch (e) {
          // Ignore profile update errors
        }

        try {
          router.replace('/change-password');
        } catch (e) {
          // Ignore navigation errors
        } finally {
          setTimeout(() => {
            isRedirectingToChangePassword = false;
          }, 1000);
        }
      }
    }

    return Promise.reject(error);
  }
);

export default client;
