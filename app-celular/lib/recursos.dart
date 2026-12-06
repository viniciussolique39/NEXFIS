// Regras simples usadas pelas telas do app (testadas em test/widget_test.dart).

/// Para qual campo da "Nova validação" vai um arquivo recebido de outro app.
/// 'xml' (notas), 'relatorio' ou null (formato não aceito).
String? grupoDoArquivo(String nome) {
  final extensao = nome.toLowerCase().split('.').last;
  if (!nome.contains('.')) return null;
  if (const ['xml', 'zip', 'rar', '7z'].contains(extensao)) return 'xml';
  if (const ['pdf', 'csv'].contains(extensao)) return 'relatorio';
  return null;
}

/// Situação de um cupom na conferência em sequência, a partir da resposta de /api/notas/<chave>.
enum Situacao { consultando, bateu, semRelatorio, diferente, conferir, foraDoRelatorio, cancelada, naoEncontrada, erro }

class ResultadoCupom {
  const ResultadoCupom(this.situacao, this.titulo, [this.detalhe = '']);

  final Situacao situacao;
  final String titulo;
  final String detalhe;
}

String _dinheiro(Object? valor) {
  if (valor is! num) return '—';
  final partes = valor.toStringAsFixed(2).split('.');
  final inteiro = partes[0].replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]}.');
  return 'R\$ $inteiro,${partes[1]}';
}

ResultadoCupom resultadoDoCupom(int status, Map<String, dynamic> dados) {
  if (status != 200) {
    return ResultadoCupom(Situacao.erro, 'Não foi possível consultar', dados['error']?.toString() ?? 'Erro $status');
  }
  final nota = dados['nota'] as Map?;
  final validacoes = (dados['validacoes'] as List?) ?? const [];
  if (nota == null || validacoes.isEmpty) {
    return const ResultadoCupom(Situacao.naoEncontrada, 'Não encontrada', 'Ainda não passou por nenhuma validação');
  }
  final ultima = Map<String, dynamic>.from(validacoes.first as Map);
  final valor = _dinheiro(nota['valor']);
  final emitente = (nota['emitente'] ?? '').toString();
  final base = [if (emitente.isNotEmpty) emitente, valor].join(' · ');
  if (nota['situacao'] == 'CANCELADA' || ultima['status'] == 'CANCELADA') {
    return ResultadoCupom(Situacao.cancelada, 'Cancelada', base);
  }
  switch (ultima['status']) {
    case 'OK':
      return ResultadoCupom(Situacao.bateu, 'Bateu com o relatório', base);
    case 'VALIDADO':
      return ResultadoCupom(Situacao.semRelatorio, 'Validada, sem relatório', base);
    case 'DIVERGENTE':
      return ResultadoCupom(
        Situacao.diferente,
        'Valor diferente',
        'Nota $valor · relatório ${_dinheiro(ultima['valorRelatorio'])}',
      );
    case 'CONFERIR':
      return ResultadoCupom(Situacao.conferir, 'Precisa de conferência', base);
    case 'FALTANTE':
      return ResultadoCupom(Situacao.foraDoRelatorio, 'Não está no relatório', base);
    default:
      return ResultadoCupom(Situacao.semRelatorio, ultima['status']?.toString() ?? 'Validada', base);
  }
}

/// A versão publicada no NEXFIS é mais nova que a instalada?
bool temVersaoNova(int instalada, Map<String, dynamic>? publicada) {
  final build = publicada?['build'];
  final sha = publicada?['sha256'];
  return build is int && build > instalada && sha is String && RegExp(r'^[0-9a-f]{64}$').hasMatch(sha);
}
