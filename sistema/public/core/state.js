// Estado compartilhado, isolado das funções de renderização.
window.XMLState = { validation: { id: null, results: [], filters: { text: '', status: '' } }, network: { busy: false }, setValidation(id, results) { this.validation.id = id; this.validation.results = results; }, setFilters(text, status) { this.validation.filters = { text, status }; } };
