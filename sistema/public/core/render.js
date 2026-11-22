// Primitivas de DOM seguras para novos componentes.
window.XMLRender = { text(node, value) { node.textContent = String(value ?? ''); }, clear(node) { node.replaceChildren(); }, rows(tbody, items, columns) { const fragment = document.createDocumentFragment(); for (const item of items) {
        const tr = document.createElement('tr');
        for (const key of columns) {
            const td = document.createElement('td');
            td.textContent = String(item[key] ?? '');
            tr.append(td);
        }
        fragment.append(tr);
    } tbody.replaceChildren(fragment); } };
