import { observeAuth, logoutUser, getUserProfile, hasActiveAccess, getNormalizedPlanStatus } from '../services/auth.service.js';
import { showToast } from '../components/ui.js';

const BILLING_CONFIG = {
  oneTimePrice: 'R$ 4,99',
  paymentLinkUrl: 'https://mpago.la/1tibYpW',
  paymentInstructions: 'Esse pagamento funciona como uma doacao opcional para apoiar o projeto.'
};

let currentUser = null;
const checkoutButton = document.getElementById('btn-open-checkout');

observeAuth(async (user) => {
  if (!user) {
    window.location.replace('/index.html');
    return;
  }

  currentUser = user;
  await syncAccessState();
});

async function syncAccessState() {
  if (!currentUser) return;

  const profile = await getUserProfile(currentUser.uid);
  const planStatus = getNormalizedPlanStatus(profile);

  renderBilling(profile, planStatus);
}

function renderBilling(profile, planStatus) {
  const statusEl = document.getElementById('billing-status');
  const userEl = document.getElementById('billing-user');
  const priceEl = document.getElementById('billing-price');
  const instructionsEl = document.getElementById('billing-instructions');

  const statusMap = {
    active: 'Apoio registrado',
    pending: 'Doacao opcional',
    canceled: 'Doacao nao concluida',
    expired: 'Link indisponivel'
  };

  statusEl.textContent = statusMap[planStatus] || 'Doacao opcional';
  statusEl.classList.toggle('active', hasActiveAccess(profile));
  userEl.textContent = `Conta: ${profile?.email || currentUser.email || ''}`;
  priceEl.textContent = BILLING_CONFIG.oneTimePrice;
  instructionsEl.textContent = BILLING_CONFIG.paymentInstructions;
}

function setLoading(button, loading) {
  button.disabled = loading;
  button.classList.toggle('btn-loading', loading);
}

checkoutButton.addEventListener('click', async () => {
  if (!currentUser) return;

  if (!BILLING_CONFIG.paymentLinkUrl) {
    showToast('Configure o link de pagamento do Mercado Pago em /src/pages/billing.js.', 'warning');
    return;
  }

  setLoading(checkoutButton, true);
  window.open(BILLING_CONFIG.paymentLinkUrl, '_blank', 'noopener,noreferrer');
  setLoading(checkoutButton, false);
});

document.getElementById('btn-back-to-app').addEventListener('click', () => {
  window.location.href = '/app.html';
});

document.getElementById('btn-logout-billing').addEventListener('click', async () => {
  await logoutUser();
  window.location.replace('/index.html');
});