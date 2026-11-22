// Serviço HTTP reutilizável (6.00.01).
window.XMLApi = { async json(url, options = {}) { let response; try {
        response = await fetch(url, options);
    }
    catch {
        throw Error('Sem comunicação com o servidor local. Verifique se o NEXFIS está aberto.');
    } let body; try {
        body = await response.json();
    }
    catch {
        throw Error('Resposta inválida do servidor.');
    } if (!response.ok)
        throw Error(body.error || `Erro HTTP ${response.status}`); return body; } };
