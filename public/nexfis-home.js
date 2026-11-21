// Retorna à Visão geral ao clicar na marca NEXFIS.
(function () {
  function voltarParaVisaoGeral() {
    const item = document.querySelector('[data-page="dashboard"], [data-view="overview"], [data-section="overview"], [data-nav="overview"], [data-route="overview"]');
    if (item) item.click();
    else window.location.hash = '#overview';
  }

  document.addEventListener('click', function (evento) {
    if (evento.target.closest('#nexfisSidebarHome, #nexfisTopbarHome')) {
      evento.preventDefault();
      voltarParaVisaoGeral();
    }
  });
})();
