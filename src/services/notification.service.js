// ================================================
// SALDO FÁCIL — Notification Service
// Lightweight browser notification preferences
// ================================================

const NOTIFICATION_STORAGE_KEY = 'sf-notifications-enabled';

function supportsNotifications() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function setNotificationsPreference(enabled) {
  localStorage.setItem(NOTIFICATION_STORAGE_KEY, String(enabled));
}

export function areNotificationsEnabled() {
  return localStorage.getItem(NOTIFICATION_STORAGE_KEY) === 'true';
}

export async function enableNotifications() {
  if (!supportsNotifications()) {
    setNotificationsPreference(false);
    return false;
  }

  if (Notification.permission === 'granted') {
    setNotificationsPreference(true);
    return true;
  }

  if (Notification.permission === 'denied') {
    setNotificationsPreference(false);
    return false;
  }

  const permission = await Notification.requestPermission();
  const granted = permission === 'granted';
  setNotificationsPreference(granted);
  return granted;
}

export function disableNotifications() {
  setNotificationsPreference(false);
}

export function initNotifications() {
  if (!supportsNotifications()) {
    setNotificationsPreference(false);
    return;
  }

  if (Notification.permission !== 'granted' && areNotificationsEnabled()) {
    setNotificationsPreference(false);
  }
}

export function setupNotificationHandler() {
  if (!supportsNotifications()) return;

  document.addEventListener('visibilitychange', () => {
    if (Notification.permission !== 'granted' && areNotificationsEnabled()) {
      setNotificationsPreference(false);
    }
  });
}
