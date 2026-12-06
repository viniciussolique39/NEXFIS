import 'package:flutter_test/flutter_test.dart';

import 'package:xml_validator_connect/main.dart';
import 'package:xml_validator_connect/recursos.dart';

void main() {
  test('endereço do computador é normalizado com a porta 4110', () {
    expect(normalizarEndereco('192.168.0.15').toString(), 'http://192.168.0.15:4110');
    expect(normalizarEndereco(' 192.168.0.15:4110 ').toString(), 'http://192.168.0.15:4110');
    expect(normalizarEndereco('http://10.0.0.2:4110/').toString(), 'http://10.0.0.2:4110');
    expect(normalizarEndereco(''), isNull);
    expect(normalizarEndereco('https://exemplo.com'), isNull);
  });

  test('chave de acesso é extraída do QR Code do cupom', () {
    const chave = '51260111222333000181650010000000071123456781';
    expect(chaveDoCodigo('https://www.sefaz.mt.gov.br/nfce/consultanfce?p=$chave|2|1|1|ABC'), chave);
    expect(chaveDoCodigo('5126 0111 2223 3300 0181 6500 1000 0000 0711 2345 6781'), chave);
    expect(chaveDoCodigo('123'), isNull);
  });

  test('toque na notificação abre só uma validação válida do mesmo computador', () {
    final base = Uri.parse('http://192.168.0.15:4110');
    const id = '687e394b-a6b2-4dc4-927e-7a5b796b6846';
    expect(enderecoDoLink(base, 'validacao:$id').toString(), 'http://192.168.0.15:4110/#validacao=$id');
    expect(enderecoDoLink(base, 'validacao:../../x'), isNull);
    expect(enderecoDoLink(base, 'https://outro.site'), isNull);
    expect(enderecoDoLink(base, null), isNull);
  });

  test('arquivo compartilhado vai para o campo certo da nova validação', () {
    expect(grupoDoArquivo('NFe5126.XML'), 'xml');
    expect(grupoDoArquivo('notas março.zip'), 'xml');
    expect(grupoDoArquivo('lote.7z'), 'xml');
    expect(grupoDoArquivo('vendas.pdf'), 'relatorio');
    expect(grupoDoArquivo('controle.CSV'), 'relatorio');
    expect(grupoDoArquivo('foto.jpg'), isNull);
    expect(grupoDoArquivo('semextensao'), isNull);
  });

  test('situação de cada cupom na conferência em sequência', () {
    Map<String, dynamic> nota(String status, {double? relatorio}) => {
          'nota': {'emitente': 'Loja X', 'valor': 1234.5, 'situacao': 'AUTORIZADA'},
          'validacoes': [
            {'status': status, 'valorRelatorio': relatorio},
            {'status': 'FALTANTE'},
          ],
        };
    expect(resultadoDoCupom(200, nota('OK')).situacao, Situacao.bateu);
    expect(resultadoDoCupom(200, nota('OK')).detalhe, 'Loja X · R\$ 1.234,50');
    final diferente = resultadoDoCupom(200, nota('DIVERGENTE', relatorio: 1200));
    expect(diferente.situacao, Situacao.diferente);
    expect(diferente.detalhe, 'Nota R\$ 1.234,50 · relatório R\$ 1.200,00');
    expect(resultadoDoCupom(200, nota('FALTANTE')).situacao, Situacao.foraDoRelatorio);
    expect(resultadoDoCupom(200, {'nota': null, 'validacoes': []}).situacao, Situacao.naoEncontrada);
    expect(resultadoDoCupom(401, {'error': 'Sessão expirada'}).situacao, Situacao.erro);
  });

  test('aviso de versão nova só com versão maior e SHA-256 válido', () {
    final sha = 'a' * 64;
    expect(temVersaoNova(4, {'build': 500000, 'sha256': sha}), isTrue);
    expect(temVersaoNova(500000, {'build': 500000, 'sha256': sha}), isFalse);
    expect(temVersaoNova(4, {'build': 500000, 'sha256': 'x'}), isFalse);
    expect(temVersaoNova(4, null), isFalse);
  });
}
