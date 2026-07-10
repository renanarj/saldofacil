// ================================================
// SALDO FÁCIL — Notification Service
// Web Push Notifications to remind user of expenses
// ================================================

import {
  getToken,
  deleteToken,
  isSupported as isMessagingSupported
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js';

import { messaging, webPushVapidKey } from '../firebase/config.js';
import {
  addUserFcmToken,
  removeUserFcmToken,
  setUserNotificationsEnabled
} from './firestore.service.js';

const NOTIFICATION_PREFS_KEY = 'sf-notifications-enabled';
const NOTIFICATION_TOKEN_KEY = 'sf-notification-token';
const DAILY_REMINDERS = [
  {
    id: 'morning',
    hour: 8,
    minute: 0,
    title: 'Bom dia! ☀️',
    body: 'Comece o dia no controle: registre seus gastos para não esquecer nada.'
  },
  {
    id: 'afternoon',
    hour: 14,
    minute: 0,
    title: 'Boa tarde! 👋',
    body: 'Lembrete rápido: já registrou os gastos de hoje no Saldo Facil?'
  },
  {
    id: 'night',
    hour: 22,
    minute: 0,
    title: 'Fechamento do dia 🌙',
    body: 'Voce conseguiu registrar todos os gastos de hoje?'
  }
];

let reminderTimeouts = [];

// Request permission for notifications
export async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    console.warn('Notificações não suportadas neste navegador');
    return false;
  }

  if (Notification.permission === 'granted') {
    return true;
  }

  if (Notification.permission !== 'denied') {
    const permission = await Notification.requestPermission();
    return permission === 'granted';
  }

  return false;
}

// Check if notifications are enabled
export function areNotificationsEnabled() {
  return localStorage.getItem(NOTIFICATION_PREFS_KEY) === 'true' && 
         Notification.permission === 'granted';
}

// Enable notifications
export async function enableNotifications(uid) {
  const granted = await requestNotificationPermission();
  if (granted) {
    localStorage.setItem(NOTIFICATION_PREFS_KEY, 'true');
    await setUserNotificationsEnabled(uid, true);
    await syncFcmToken(uid);
    scheduleDailyNotifications();
    return true;
  }
  return false;
}

// Disable notifications
export async function disableNotifications(uid) {
  localStorage.setItem(NOTIFICATION_PREFS_KEY, 'false');
  clearReminderTimeouts();
  await setUserNotificationsEnabled(uid, false);
  await cleanupFcmToken(uid);
}

async function syncFcmToken(uid) {
  if (!uid) return;

  if (!('serviceWorker' in navigator)) {
    console.warn('Service Worker indisponivel para FCM.');
    return;
  }

  if (!webPushVapidKey || webPushVapidKey === 'COLE_AQUI_SUA_CHAVE_VAPID_PUBLICA') {
    console.warn('Chave VAPID nao configurada. Push em background desabilitado.');
    return;
  }

  const supported = await isMessagingSupported();
  if (!supported) {
    console.warn('Firebase Messaging nao suportado neste navegador.');
    return;
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const token = await getToken(messaging, {
      vapidKey: webPushVapidKey,
      serviceWorkerRegistration: registration
    });

    if (!token) return;

    const previousToken = localStorage.getItem(NOTIFICATION_TOKEN_KEY);
    if (previousToken && previousToken !== token) {
      await removeUserFcmToken(uid, previousToken);
    }

    localStorage.setItem(NOTIFICATION_TOKEN_KEY, token);
    await addUserFcmToken(uid, token);
  } catch (error) {
    console.error('Falha ao sincronizar token FCM:', error);
  }
}

async function cleanupFcmToken(uid) {
  const supported = await isMessagingSupported();
  const token = localStorage.getItem(NOTIFICATION_TOKEN_KEY);

  if (uid && token) {
    try {
      await removeUserFcmToken(uid, token);
    } catch (error) {
      console.error('Falha ao remover token FCM do perfil:', error);
    }
  }

  if (supported && token) {
    try {
      await deleteToken(messaging);
    } catch (error) {
      console.error('Falha ao invalidar token FCM local:', error);
    }
  }

  localStorage.removeItem(NOTIFICATION_TOKEN_KEY);
}

function clearReminderTimeouts() {
  reminderTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
  reminderTimeouts = [];
}

function getDelayUntil(hour, minute) {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);

  if (target <= now) {
    target.setDate(target.getDate() + 1);
  }

  return target.getTime() - now.getTime();
}

function scheduleReminder(reminder) {
  const delay = getDelayUntil(reminder.hour, reminder.minute);

  const timeoutId = setTimeout(() => {
    if (!areNotificationsEnabled()) return;

    sendNotification(reminder);
    scheduleReminder(reminder);
  }, delay);

  reminderTimeouts.push(timeoutId);
}

// Schedule 3 notifications per day while app/browser is active
export function scheduleDailyNotifications() {
  if (!areNotificationsEnabled()) return;

  clearReminderTimeouts();
  DAILY_REMINDERS.forEach(scheduleReminder);
}

// Send the notification
export function sendNotification(reminder) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const title = reminder?.title || '💰 Lembrete Saldo Facil';
  const options = {
    body: reminder?.body || 'Hora de registrar seus gastos de hoje! Quanto voce gastou?',
    icon: '/public/icons/icon-192.png',
    badge: '/public/icons/icon-192.png',
    tag: reminder ? `saldo-facil-reminder-${reminder.id}` : 'saldo-facil-reminder',
    requireInteraction: false,
    actions: [
      { action: 'open', title: 'Registrar gasto' },
      { action: 'close', title: 'Depois' }
    ]
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then(registration => {
      registration.showNotification(title, options);
    });
  } else {
    new Notification(title, options);
  }
}

// Initialize notification system
export async function initNotifications(uid) {
  // Only initialize if user previously enabled
  if (localStorage.getItem(NOTIFICATION_PREFS_KEY) === 'true') {
    if ('Notification' in window && Notification.permission === 'granted') {
      await setUserNotificationsEnabled(uid, true);
      await syncFcmToken(uid);
      scheduleDailyNotifications();
    }
  }
}

// Handle notification click
export function setupNotificationHandler() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data.type === 'NOTIFICATION_CLICK') {
        if (event.data.action === 'open') {
          // Open the app
          window.focus();
          window.location.href = '/app.html';
        }
      }
    });
  }
}
