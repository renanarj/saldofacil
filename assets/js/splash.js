(() => {
  const splash = document.getElementById('splash-screen');
  const brand = document.getElementById('splash-brand');
  const appRoot = document.body;

  if (!splash || !brand) {
    return;
  }

  let appIsReady = false;
  let timelineFinished = false;
  let isExiting = false;

  // Etapa 7: quebra o nome da marca em letras para animar caractere por caractere.
  const brandText = brand.textContent || 'Saldo Facil';
  const letters = Array.from(brandText);
  brand.textContent = '';

  letters.forEach((char, index) => {
    const span = document.createElement('span');
    span.className = 'char';
    span.textContent = char;
    span.style.animation = `taglineIn 320ms cubic-bezier(0.16, 1, 0.3, 1) ${2050 + index * 44}ms forwards`;
    brand.appendChild(span);
  });

  // Etapa 1: aguarda 300ms para sair da tela escura e iniciar o restante da timeline.
  setTimeout(() => {
    splash.classList.add('splash-start');
  }, 300);

  // Marca o fim da timeline principal (~2.5s) antes de permitir a transicao final.
  setTimeout(() => {
    timelineFinished = true;
    tryExitSplash();
  }, 2500);

  // Exposto para o app.js: o dashboard so aparece quando os dados iniciais estiverem prontos.
  window.dismissSplashScreen = () => {
    appIsReady = true;
    tryExitSplash();
  };

  function tryExitSplash() {
    if (isExiting || !appIsReady || !timelineFinished) {
      return;
    }

    isExiting = true;

    // Etapa 8: pequena espera adicional antes do fade-out para reforcar o efeito premium.
    setTimeout(() => {
      appRoot.classList.add('app-ready');
      splash.classList.add('splash-exit');
      splash.addEventListener('transitionend', () => splash.remove(), { once: true });
    }, 900);
  }
})();
