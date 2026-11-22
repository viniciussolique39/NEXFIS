(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clean = value => String(value || '').trim().replace(/\s+/g, ' ');
  const valid = value => clean(value).split(' ').filter(Boolean).length >= 2 && clean(value).length <= 100;
  let current = '';
  let editing = false;
  const error = message => { $('nexfisProfileError').textContent = message; $('nexfisProfileError').hidden = false; };
  function render(name) {
    current = name;
    $('nexfisWelcomeName').textContent = name ? name.split(' ')[0] + '!' : '!';
    $('nexfisProfileDisplay').textContent = name || 'Não cadastrado';
    $('nexfisResponsibleName').textContent = name;
    $('nexfisResponsibleBadge').hidden = !name;
  }
  function open(edit = false) {
    editing = edit;
    $('nexfisProfileTitle').textContent = edit ? 'Alterar meu nome' : 'Bem-vindo ao NEXFIS';
    $('nexfisProfileInput').value = edit ? current : '';
    $('nexfisProfileCancel').hidden = !edit;
    $('nexfisProfileError').hidden = true;
    $('nexfisProfileOverlay').hidden = false;
    document.body.classList.add('nexfis-profile-locked');
    $('nexfisProfileInput').focus();
  }
  function close() {
    $('nexfisProfileOverlay').hidden = true;
    document.body.classList.remove('nexfis-profile-locked');
  }
  async function load() {
    try {
      const response = await fetch('/api/installation/profile', { cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível consultar o cadastro local.');
      const data = await response.json();
      const name = clean(data.profile?.nome_completo);
      if (data.profile === null) { render(''); open(); }
      else if (valid(name)) { render(name); close(); }
      else throw new Error('Cadastro local inválido.');
      $('nexfisProfileStatus').hidden = true;
    } catch (e) {
      $('nexfisProfileOverlay').hidden = true;
      $('nexfisProfileStatus').hidden = false;
      $('nexfisProfileStatusMessage').textContent = 'Não foi possível consultar o cadastro no SQLite. Verifique o serviço NEXFIS e tente novamente.';
    }
  }
  document.addEventListener('DOMContentLoaded', () => {
    // Bloqueia interação até confirmar o cadastro no banco.
    document.body.classList.add('nexfis-profile-locked');
    $('nexfisProfileStatus').hidden = false;
    $('nexfisProfileRetry').addEventListener('click', load);
    load();
    $('nexfisEditProfile')?.addEventListener('click', () => open(true));
    $('nexfisProfileCancel')?.addEventListener('click', () => { if (valid(current)) close(); });
    $('nexfisProfileForm').addEventListener('submit', async event => {
      event.preventDefault();
      const name = clean($('nexfisProfileInput').value);
      if (!valid(name)) return error('Informe seu nome completo (nome e sobrenome).');
      const submit = $('nexfisProfileForm').querySelector('[type=submit]');
      submit.disabled = true;
      try {
        const response = await fetch('/api/installation/profile', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ name }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Falha ao salvar o cadastro.');
        render(clean(data.profile.nome_completo));
        close();
        window.dispatchEvent(new CustomEvent('nexfis:profile-updated', { detail: { name: current } }));
      } catch (e) { error(e.message); }
      finally { submit.disabled = false; }
    });
  });
  window.nexfisProfileName = () => current;
})();
