const admin = require('firebase-admin');
const logger = require('firebase-functions/logger');
const { defineSecret } = require('firebase-functions/params');
const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');

admin.initializeApp();

const db = admin.firestore();
const mercadoPagoAccessToken = defineSecret('MERCADO_PAGO_ACCESS_TOKEN');

const REGION = 'southamerica-east1';
const PLAN_PRICE = 49.9;
const PLAN_TYPE = 'premium_lifetime';
const PUSH_TIME_ZONE = 'America/Sao_Paulo';
const PUSH_WEB_URL = `https://${process.env.GCLOUD_PROJECT}.web.app/app.html`;

const REMINDER_MESSAGES = {
  morning: {
    title: 'Bom dia! ☀️',
    body: 'Comece o dia no controle: registre seus gastos para nao esquecer nada.',
    tag: 'saldo-facil-reminder-morning'
  },
  afternoon: {
    title: 'Boa tarde! 👋',
    body: 'Lembrete rapido: ja registrou os gastos de hoje no Saldo Facil?',
    tag: 'saldo-facil-reminder-afternoon'
  },
  night: {
    title: 'Fechamento do dia 🌙',
    body: 'Voce conseguiu registrar todos os gastos de hoje?',
    tag: 'saldo-facil-reminder-night'
  }
};

exports.createCheckout = onRequest({
  region: REGION,
  cors: true,
  secrets: [mercadoPagoAccessToken]
}, async (request, response) => {
  if (request.method === 'OPTIONS') {
    response.status(204).send('');
    return;
  }

  if (request.method !== 'POST') {
    response.status(405).json({ message: 'Metodo nao permitido.' });
    return;
  }

  try {
    const authHeader = request.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      response.status(401).json({ message: 'Sessao invalida.' });
      return;
    }

    const decoded = await admin.auth().verifyIdToken(match[1]);
    const userRef = db.collection('users').doc(decoded.uid);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      response.status(404).json({ message: 'Perfil do usuario nao encontrado.' });
      return;
    }

    const user = userSnap.data();
    if (hasActiveAccess(user)) {
      response.status(200).json({ checkoutUrl: `${request.headers.origin || ''}/app.html` });
      return;
    }

    const baseUrl = request.headers.origin || `https://${process.env.GCLOUD_PROJECT}.web.app`;
    const preferencePayload = {
      items: [
        {
          id: 'premium-lifetime',
          title: 'Saldo Facil Premium Vitalicio',
          description: 'Pagamento unico para liberar o acesso premium ao app Saldo Facil.',
          quantity: 1,
          currency_id: 'BRL',
          unit_price: PLAN_PRICE
        }
      ],
      payer: {
        email: decoded.email || user.email || undefined,
        name: user.name || undefined
      },
      external_reference: decoded.uid,
      metadata: {
        uid: decoded.uid,
        planType: PLAN_TYPE
      },
      back_urls: {
        success: `${baseUrl}/pagamento.html?status=success`,
        pending: `${baseUrl}/pagamento.html?status=pending`,
        failure: `${baseUrl}/pagamento.html?status=failure`
      },
      auto_return: 'approved',
      notification_url: `${baseUrl}/api/payment-webhook`,
      statement_descriptor: 'SALDOFACIL'
    };

    const mercadoPagoResponse = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mercadoPagoAccessToken.value()}`
      },
      body: JSON.stringify(preferencePayload)
    });

    const data = await mercadoPagoResponse.json();
    if (!mercadoPagoResponse.ok) {
      logger.error('Mercado Pago preference error', data);
      response.status(502).json({ message: 'Falha ao criar checkout no Mercado Pago.' });
      return;
    }

    await userRef.set({
      planStatus: 'pending',
      planType: PLAN_TYPE,
      paymentProvider: 'mercado_pago',
      checkoutPreferenceId: data.id,
      checkoutCreatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });

    response.status(200).json({
      checkoutUrl: data.init_point,
      sandboxCheckoutUrl: data.sandbox_init_point || null
    });
  } catch (error) {
    logger.error('createCheckout failed', error);
    response.status(500).json({ message: 'Nao foi possivel iniciar o pagamento.' });
  }
});

exports.mercadoPagoWebhook = onRequest({
  region: REGION,
  secrets: [mercadoPagoAccessToken]
}, async (request, response) => {
  if (request.method !== 'POST') {
    response.status(405).send('Method Not Allowed');
    return;
  }

  try {
    const paymentId = extractPaymentId(request);
    if (!paymentId) {
      response.status(202).json({ received: true, ignored: true });
      return;
    }

    const payment = await getMercadoPagoPayment(paymentId);
    const uid = payment.external_reference || payment.metadata?.uid;
    if (!uid) {
      logger.warn('Webhook without uid reference', payment);
      response.status(202).json({ received: true, ignored: true });
      return;
    }

    const userRef = db.collection('users').doc(uid);
    const currentSnap = await userRef.get();
    const currentData = currentSnap.exists ? currentSnap.data() : null;

    const nextState = mapPaymentState(payment.status);
    const payload = {
      planStatus: nextState.planStatus,
      paymentProvider: 'mercado_pago',
      planType: PLAN_TYPE,
      lastPaymentId: String(payment.id),
      lastPaymentStatus: payment.status || 'unknown',
      lastPaymentAmount: payment.transaction_amount || PLAN_PRICE,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastPaymentAt: admin.firestore.FieldValue.serverTimestamp()
    };

    if (nextState.planStatus === 'active') {
      payload.accessUntil = null;
    } else if (nextState.planStatus === 'canceled' && !hasFutureAccess(currentData?.accessUntil)) {
      payload.accessUntil = null;
    }

    await userRef.set(payload, { merge: true });
    response.status(200).json({ received: true });
  } catch (error) {
    logger.error('mercadoPagoWebhook failed', error);
    response.status(500).json({ received: false });
  }
});

function extractPaymentId(request) {
  return request.query['data.id'] ||
    request.query.id ||
    request.body?.data?.id ||
    request.body?.id ||
    null;
}

async function getMercadoPagoPayment(paymentId) {
  const mercadoPagoResponse = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${mercadoPagoAccessToken.value()}`
    }
  });

  const data = await mercadoPagoResponse.json();
  if (!mercadoPagoResponse.ok) {
    logger.error('Mercado Pago payment fetch error', data);
    throw new Error('Mercado Pago payment lookup failed');
  }
  return data;
}

function mapPaymentState(status) {
  if (status === 'approved') {
    return { planStatus: 'active' };
  }

  if (status === 'pending' || status === 'in_process' || status === 'in_mediation') {
    return { planStatus: 'pending' };
  }

  return { planStatus: 'canceled' };
}

function hasActiveAccess(user) {
  if (!user || user.planStatus !== 'active') return false;
  const accessDate = toDate(user.accessUntil);
  if (!accessDate) return true;
  return accessDate.getTime() > Date.now();
}

function hasFutureAccess(accessUntil) {
  const accessDate = toDate(accessUntil);
  return !!(accessDate && accessDate.getTime() > Date.now());
}

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

exports.sendMorningReminder = onSchedule({
  region: REGION,
  schedule: '0 8 * * *',
  timeZone: PUSH_TIME_ZONE
}, async () => {
  await sendScheduledReminder('morning');
});

exports.sendAfternoonReminder = onSchedule({
  region: REGION,
  schedule: '0 14 * * *',
  timeZone: PUSH_TIME_ZONE
}, async () => {
  await sendScheduledReminder('afternoon');
});

exports.sendNightReminder = onSchedule({
  region: REGION,
  schedule: '0 22 * * *',
  timeZone: PUSH_TIME_ZONE
}, async () => {
  await sendScheduledReminder('night');
});

async function sendScheduledReminder(period) {
  const reminder = REMINDER_MESSAGES[period];
  if (!reminder) {
    logger.error('Periodo de lembrete invalido.', { period });
    return;
  }

  const usersSnap = await db.collection('users')
    .where('notificationsEnabled', '==', true)
    .get();

  if (usersSnap.empty) {
    logger.info('Nenhum usuario com notificacoes habilitadas.', { period });
    return;
  }

  const tokenEntries = [];
  usersSnap.forEach((docSnap) => {
    const tokens = docSnap.get('fcmTokens');
    if (!Array.isArray(tokens)) return;

    tokens.forEach((token) => {
      if (!token || typeof token !== 'string') return;
      tokenEntries.push({ uid: docSnap.id, token });
    });
  });

  if (tokenEntries.length === 0) {
    logger.info('Nenhum token FCM valido encontrado.', { period });
    return;
  }

  const chunks = chunkList(tokenEntries, 500);
  const invalidTokensByUser = new Map();
  let sentCount = 0;

  for (const batch of chunks) {
    const tokens = batch.map((item) => item.token);
    const response = await admin.messaging().sendEachForMulticast({
      tokens,
      notification: {
        title: reminder.title,
        body: reminder.body
      },
      webpush: {
        fcmOptions: {
          link: PUSH_WEB_URL
        },
        notification: {
          icon: '/public/icons/icon-192.png',
          badge: '/public/icons/icon-192.png',
          tag: reminder.tag,
          requireInteraction: false
        }
      },
      data: {
        url: '/app.html',
        tag: reminder.tag,
        period
      }
    });

    response.responses.forEach((result, index) => {
      if (result.success) {
        sentCount += 1;
        return;
      }

      const errorCode = result.error?.code || '';
      if (isInvalidTokenError(errorCode)) {
        const item = batch[index];
        if (!item) return;
        if (!invalidTokensByUser.has(item.uid)) {
          invalidTokensByUser.set(item.uid, []);
        }
        invalidTokensByUser.get(item.uid).push(item.token);
      }
    });
  }

  await Promise.all(
    Array.from(invalidTokensByUser.entries()).map(([uid, tokens]) =>
      db.collection('users').doc(uid).set({
        fcmTokens: admin.firestore.FieldValue.arrayRemove(...tokens),
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true })
    )
  );

  logger.info('Lembrete enviado.', {
    period,
    users: usersSnap.size,
    tokens: tokenEntries.length,
    sentCount,
    invalidRemoved: Array.from(invalidTokensByUser.values()).reduce((sum, arr) => sum + arr.length, 0)
  });
}

function isInvalidTokenError(code) {
  return code === 'messaging/invalid-registration-token' ||
    code === 'messaging/registration-token-not-registered';
}

function chunkList(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}