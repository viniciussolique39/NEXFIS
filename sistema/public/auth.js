// NEXFIS: login, primeiro acesso, minha conta e gestão de usuários.
// Carregado antes dos demais scripts para que qualquer resposta 401 traga a tela de login.
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const ROLE_NAMES = { admin: 'Administrador', operador: 'Operador', auditor: 'Auditor' };
    let current = null;
    // Senha só com números (o padrão da equipe): teclado numérico no celular. Quem usa letras
    // troca pelo botão abaixo do campo, e o navegador lembra a escolha.
    function teclado(modo) {
        const campo = $('nexfisAuthPassword');
        const botao = $('nexfisAuthKeyboard');
        if (!campo || !botao) return;
        campo.inputMode = modo === 'text' ? 'text' : 'numeric';
        botao.textContent = modo === 'text' ? 'Minha senha é só de números' : 'Minha senha tem letras';
    }
    let mode = 'loading';

    // Sessão expirada em qualquer tela: volta para o login.
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
        const response = await originalFetch(...args);
        const url = String(args[0]?.url || args[0] || '');
        if (response.status === 401 && current && !url.includes('/api/auth/'))
            showLogin('Sua sessão expirou. Entre novamente.');
        return response;
    };

    async function request(url, method = 'GET', body) {
        const response = await originalFetch(url, {
            method,
            cache: 'no-store',
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Falha na comunicação com o NEXFIS.');
        return data;
    }

    // ------------------------------------------------------------------ tela de acesso
    function setMode(next, intro) {
        mode = next;
        const setup = next === 'setup';
        $('nexfisAuthOverlay').hidden = false;
        document.body.classList.add('nexfis-profile-locked');
        $('nexfisAuthTitle').textContent = setup ? 'Configurar o NEXFIS' : 'Entrar no NEXFIS';
        $('nexfisAuthIntro').textContent = intro;
        for (const el of document.querySelectorAll('[data-setup-only]')) el.hidden = !setup;
        $('nexfisAuthName').required = setup;
        $('nexfisAuthPassword').autocomplete = setup ? 'new-password' : 'current-password';
        $('nexfisAuthSubmit').textContent = setup ? 'Criar administrador e entrar' : 'Entrar';
        $('nexfisAuthSubmit').disabled = false;
        $('nexfisAuthPassword').value = '';
        let salvo = null;
        try {
            salvo = localStorage.getItem('nexfis.teclado');
        } catch {}
        teclado(setup ? 'text' : salvo || 'numeric');
        $('nexfisAuthError').hidden = true;
        (setup ? $('nexfisAuthName') : $('nexfisAuthUser')).focus();
    }
    function showLogin(message) {
        current = null;
        document.body.classList.remove('perfil-admin', 'perfil-operador', 'perfil-auditor');
        setMode('login', message || 'Informe seu usuário e senha.');
    }
    function showError(message) {
        $('nexfisAuthError').textContent = message;
        $('nexfisAuthError').hidden = false;
    }

    function enter(user) {
        current = user;
        $('nexfisAuthOverlay').hidden = true;
        document.body.classList.remove(
            'nexfis-profile-locked',
            'perfil-admin',
            'perfil-operador',
            'perfil-auditor'
        );
        document.body.classList.add('perfil-' + user.perfil);
        const firstName = user.nome.split(' ')[0];
        $('nexfisWelcomeName').textContent = firstName + '!';
        $('nexfisResponsibleName').textContent = user.nome;
        $('nexfisResponsibleBadge').hidden = false;
        $('nexfisProfileDisplay').textContent = user.nome;
        $('accountUsername').textContent = user.usuario;
        $('accountRole').textContent = ROLE_NAMES[user.perfil] || user.perfil;
        const initials = String(user.nome || user.usuario || '?')
            .trim()
            .split(/\s+/)
            .filter((word, index, words) => index === 0 || index === words.length - 1)
            .map(word => word[0])
            .join('')
            .toUpperCase();
        if ($('cfgAvatar')) $('cfgAvatar').textContent = initials || '?';
        document.querySelector('#passwordForm [name=username]').value = user.usuario;
        applyPermissions(user.perfil);
        if (typeof page === 'function') page('dashboard');
        window.dispatchEvent(new CustomEvent('nexfis:login', { detail: { perfil: user.perfil } }));
    }

    // Esconde o que o perfil não pode usar. O servidor recusa de qualquer forma (403).
    function applyPermissions(role) {
        const isAdmin = role === 'admin';
        const canValidate = role === 'admin' || role === 'operador';
        $('usersCard').hidden = !isAdmin;
        $('lgpdCard').hidden = !isAdmin;
        $('backupCard').hidden = !isAdmin;
        $('cfgLogsRow').hidden = !isAdmin;
        // Menu lateral das configurações: só as seções que este perfil vê.
        for (const link of document.querySelectorAll('.cf-nav a'))
            link.hidden = !!document.querySelector(link.getAttribute('href'))?.hidden;
        for (const id of [
            'headerLogsButton',
            'downloadBackup',
            'restoreBackup',
            'restoreBackupFile',
            'cfgOpenLogs',
        ])
            if ($(id)) $(id).hidden = !isAdmin;
        const audit = document.querySelector('[data-page="auditoria"]');
        if (audit) audit.hidden = !isAdmin;
        for (const id of ['run', 'reprocess', 'heroStart']) {
            const button = $(id);
            if (!button) continue;
            button.disabled = !canValidate;
            button.title = canValidate ? '' : 'Seu perfil (auditor) permite apenas consultar.';
        }
        if (isAdmin) {
            loadUsers();
            loadPrivacy();
        }
    }

    $('nexfisAuthKeyboard')?.addEventListener('click', () => {
        const modo = $('nexfisAuthPassword').inputMode === 'numeric' ? 'text' : 'numeric';
        try {
            localStorage.setItem('nexfis.teclado', modo);
        } catch {}
        teclado(modo);
        // Reabre o teclado já no modo novo.
        $('nexfisAuthPassword').blur();
        $('nexfisAuthPassword').focus();
    });
    $('nexfisAuthForm').addEventListener('submit', async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const body = { usuario: form.get('usuario'), senha: form.get('senha') };
        if (mode === 'setup') body.nome = form.get('nome');
        $('nexfisAuthSubmit').disabled = true;
        $('nexfisAuthError').hidden = true;
        try {
            const data = await request(
                mode === 'setup' ? '/api/auth/setup' : '/api/auth/login',
                'POST',
                body
            );
            enter(data.usuario);
        } catch (error) {
            showError(error.message);
        } finally {
            $('nexfisAuthSubmit').disabled = false;
            $('nexfisAuthPassword').value = '';
        }
    });

    async function start() {
        try {
            const status = await request('/api/auth/status');
            if (status.usuario) return enter(status.usuario);
            if (!status.configurado) {
                setMode(
                    'setup',
                    'Primeiro acesso: crie a conta de administrador. Depois você poderá cadastrar as demais pessoas.'
                );
                if (status.nomeSugerido) $('nexfisAuthName').value = status.nomeSugerido;
                return;
            }
            showLogin();
        } catch {
            setMode(
                'loading',
                'Não foi possível falar com o serviço NEXFIS. Verifique se ele está em execução e recarregue a página.'
            );
            $('nexfisAuthSubmit').disabled = true;
        }
    }

    // ------------------------------------------------------------------ minha conta
    function bindAccount() {
        $('headerLogoutButton').addEventListener('click', async () => {
            try {
                await request('/api/auth/logout', 'POST');
            } catch {}
            location.reload();
        });
        $('passwordForm').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            try {
                await request('/api/auth/password', 'POST', {
                    atual: data.get('atual'),
                    nova: data.get('nova'),
                });
                form.reset();
                $('passwordStatus').textContent =
                    'Senha alterada. As outras sessões desta conta foram encerradas.';
            } catch (error) {
                $('passwordStatus').textContent = error.message;
            }
        });
    }

    // ------------------------------------------------------------------ usuários (admin)
    async function loadUsers() {
        try {
            const { usuarios } = await request('/api/users');
            const body = $('usersRows');
            body.replaceChildren();
            for (const user of usuarios) {
                const row = document.createElement('tr');
                const cells = [user.nome, user.usuario];
                for (const value of cells) {
                    const cell = document.createElement('td');
                    cell.textContent = value;
                    row.append(cell);
                }
                const roleCell = document.createElement('td');
                const select = document.createElement('select');
                for (const [value, label] of Object.entries(ROLE_NAMES))
                    select.append(new Option(label, value));
                select.value = user.perfil;
                select.setAttribute('aria-label', 'Perfil de ' + user.nome);
                select.onchange = () => updateUser(user.usuario, { perfil: select.value });
                roleCell.append(select);
                const stateCell = document.createElement('td');
                stateCell.textContent = user.ativo ? 'Ativa' : 'Desativada';
                const actions = document.createElement('td');
                const toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.className = 'outline';
                toggle.textContent = user.ativo ? 'Desativar' : 'Reativar';
                toggle.onclick = () => updateUser(user.usuario, { ativo: !user.ativo });
                const reset = document.createElement('button');
                reset.type = 'button';
                reset.className = 'outline';
                reset.textContent = 'Redefinir senha';
                reset.onclick = () => {
                    const senha = window.prompt(
                        'Nova senha para ' +
                            user.nome +
                            ' (mínimo 10 caracteres: letras e números, ou só números):'
                    );
                    if (senha) updateUser(user.usuario, { senha });
                };
                actions.append(toggle, reset);
                row.append(roleCell, stateCell, actions);
                body.append(row);
            }
        } catch (error) {
            $('usersStatus').textContent = error.message;
        }
    }
    async function updateUser(username, changes) {
        try {
            await request('/api/users/' + encodeURIComponent(username), 'PATCH', changes);
            $('usersStatus').textContent = 'Conta atualizada.';
        } catch (error) {
            $('usersStatus').textContent = error.message;
        }
        loadUsers();
    }
    function bindUsers() {
        $('userCreateForm').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = Object.fromEntries(new FormData(form));
            try {
                await request('/api/users', 'POST', data);
                form.reset();
                $('usersStatus').textContent =
                    'Conta criada. Informe a senha inicial à pessoa e peça que a troque.';
                loadUsers();
            } catch (error) {
                $('usersStatus').textContent = error.message;
            }
        });
    }

    // ------------------------------------------------------------------ LGPD (admin)
    const dateBR = iso => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
    async function loadPrivacy() {
        try {
            const info = await request('/api/admin/lgpd/expurgo');
            $('lgpdSummary').textContent = info.validacoes
                ? `${info.validacoes} validação(ões) anteriores a ${dateBR(info.limite)} já passaram do prazo de guarda (a mais antiga é de ${dateBR(info.maisAntiga)}).`
                : `Nenhuma validação passou do prazo de guarda. Só podem ser expurgadas as anteriores a ${dateBR(info.limite)}.`;
            $('lgpdPurge').disabled = !info.validacoes;
        } catch (error) {
            $('lgpdSummary').textContent = error.message;
        }
    }
    function bindPrivacy() {
        $('lgpdPurge').addEventListener('click', async () => {
            const typed = window.prompt(
                'O expurgo apaga definitivamente as validações vencidas e os XMLs que só elas usavam. ' +
                    'Os backups antigos deixam de conter esses dados conforme forem substituídos. ' +
                    'Digite EXPURGAR para confirmar:'
            );
            if (typed !== 'EXPURGAR') return;
            try {
                const result = await request('/api/admin/lgpd/expurgo', 'POST', { confirmar: typed });
                $('lgpdStatus').textContent =
                    `Expurgo concluído: ${result.validacoes} validação(ões) e ${result.arquivos} arquivo(s) removidos.`;
            } catch (error) {
                $('lgpdStatus').textContent = error.message;
            }
            loadPrivacy();
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindAccount();
        bindUsers();
        bindPrivacy();
        start();
    });
    window.nexfisCurrentUser = () => current;
})();
