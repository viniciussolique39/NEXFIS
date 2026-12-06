// NEXFIS: management
$('downloadBackup').onclick = async () => {
    try {
        const r = await fetch('/api/admin/backup');
        if (!r.ok) throw Error((await r.json()).error);
        const blob = await r.blob(),
            a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'NEXFIS_backup_' + new Date().toISOString().slice(0, 10) + '.zip';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        $('backupMessage').textContent = 'Backup gerado. Armazene o ZIP em local seguro.';
    } catch (e) {
        $('backupMessage').textContent = e.message;
    }
};
// 5.00.06c — menu acessível, com aparência consistente e seleção sincronizada.
(function initResultFilter() {
    const widget = document.getElementById('resultFilterWidget');
    const select = document.getElementById('filter');
    const trigger = document.getElementById('filterTrigger');
    const menu = document.getElementById('filterOptions');
    const label = document.getElementById('filterLabel');
    if (!widget || !select || !trigger || !menu) return;
    const buttons = [...menu.querySelectorAll('[data-value]')];
    function sync() {
        const option = select.options[select.selectedIndex];
        label.textContent = option?.textContent || 'Todos os resultados';
        buttons.forEach(b => b.setAttribute('aria-selected', String(b.dataset.value === select.value)));
    }
    function close() {
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        widget.classList.remove('is-open');
    }
    function open() {
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        widget.classList.add('is-open');
        (buttons.find(b => b.dataset.value === select.value) || buttons[0]).focus();
    }
    trigger.addEventListener('click', () => (menu.hidden ? open() : close()));
    buttons.forEach((b, i) => {
        b.addEventListener('click', () => {
            select.value = b.dataset.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            sync();
            close();
            trigger.focus();
        });
        b.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
            } else if (e.key === 'Home') {
                e.preventDefault();
                buttons[0].focus();
            } else if (e.key === 'End') {
                e.preventDefault();
                buttons[buttons.length - 1].focus();
            }
        });
    });
    document.addEventListener('pointerdown', e => {
        if (!widget.contains(e.target)) close();
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !menu.hidden) {
            close();
            trigger.focus();
        }
    });
    select.addEventListener('change', sync);
    // O fluxo existente também redefine select.value diretamente após uma nova validação.
    const originalRender = window.render;
    if (typeof originalRender === 'function')
        window.render = function (...args) {
            sync();
            return originalRender(...args);
        };
    sync();
})();
// 6.00.0: proteção visual contra submissões simultâneas e falhas de rede.
(function () {
    // 'run' não entra aqui: runValidation controla o botão até a resposta do servidor.
    const protectedIds = ['downloadBackup', 'verifyAudit'];
    for (const id of protectedIds) {
        const button = document.getElementById(id);
        if (!button) continue;
        button.addEventListener(
            'click',
            () => {
                if (button.dataset.busy === 'true') return;
                button.dataset.busy = 'true';
                button.setAttribute('aria-busy', 'true');
                button.disabled = true;
                const old = button.textContent;
                button.textContent = 'Processando…';
                setTimeout(() => {
                    button.disabled = false;
                    button.textContent = old;
                    button.removeAttribute('aria-busy');
                    delete button.dataset.busy;
                }, 1500);
            },
            { capture: true }
        );
    }
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            const dialog = document.querySelector('dialog[open]');
            if (dialog) dialog.close();
        }
    });
})();

// 6.00.04c: o filtro permanece dentro de seu componente.
// Evita conflito entre menus deslocados e cliques que atingem outros controles.
(() => {
    const widget = document.getElementById('resultFilterWidget');
    if (!widget) return;
    widget.addEventListener('click', event => event.stopPropagation());
    widget.addEventListener('pointerdown', event => event.stopPropagation());
})();

async function sendBackup(url, file, headers = {}) {
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', ...headers },
        body: file,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
}
$('restoreBackup').onclick = async () => {
    const file = $('restoreBackupFile').files[0];
    const message = $('backupMessage');
    if (!file) {
        message.textContent = 'Selecione o arquivo ZIP de backup.';
        return;
    }
    const button = $('restoreBackup');
    button.disabled = true;
    message.textContent = 'Conferindo o backup...';
    try {
        const preview = await sendBackup('/api/admin/restore/preview', file);
        const dialog = $('restoreBackupPreview');
        const confirm = $('confirmRestoreBackup');
        const status = $('restoreBackupProgress');
        $('restoreBackupDate').textContent = preview.date
            ? new Date(preview.date).toLocaleString('pt-BR')
            : 'Data indisponível';
        $('restoreBackupCount').textContent = preview.validations.toLocaleString('pt-BR');
        $('restoreBackupDirectory').textContent = preview.safetyCopyDirectory;
        message.textContent = '';
        status.textContent = '';
        confirm.onclick = async () => {
            confirm.disabled = true;
            status.textContent = 'Restaurando...';
            try {
                const result = await sendBackup('/api/admin/restore', file, {
                    'X-Nexfis-Restore': 'confirmado',
                    'X-Nexfis-Backup-Hash': preview.fingerprint,
                });
                alert('Backup restaurado. Cópia anterior: ' + result.safetyCopyPath);
                location.reload();
            } catch (error) {
                status.textContent = error.message;
            } finally {
                confirm.disabled = false;
            }
        };
        dialog.showModal();
    } catch (error) {
        message.textContent = error.message;
    } finally {
        button.disabled = false;
    }
};
