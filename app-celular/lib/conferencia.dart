// Conferir vários cupons em sequência: a câmera fica aberta e cada cupom lido entra na lista
// com a situação dele no NEXFIS.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'main.dart';
import 'recursos.dart';

class _Item {
  _Item(this.chave);

  final String chave;
  ResultadoCupom resultado = const ResultadoCupom(Situacao.consultando, 'Consultando…');
}

const _cores = {
  Situacao.consultando: Colors.white54,
  Situacao.bateu: Color(0xFF3FD45A),
  Situacao.semRelatorio: Color(0xFF7FA6F5),
  Situacao.diferente: Color(0xFFFBB315),
  Situacao.conferir: Color(0xFFFBB315),
  Situacao.foraDoRelatorio: Color(0xFFFF6B6C),
  Situacao.naoEncontrada: Color(0xFFFF6B6C),
  Situacao.cancelada: Colors.white54,
  Situacao.erro: Color(0xFFFF6B6C),
};

const _icones = {
  Situacao.consultando: Icons.hourglass_top,
  Situacao.bateu: Icons.check_circle,
  Situacao.semRelatorio: Icons.info,
  Situacao.diferente: Icons.warning_amber_rounded,
  Situacao.conferir: Icons.warning_amber_rounded,
  Situacao.foraDoRelatorio: Icons.cancel,
  Situacao.naoEncontrada: Icons.cancel,
  Situacao.cancelada: Icons.block,
  Situacao.erro: Icons.error_outline,
};

class TelaConferencia extends StatefulWidget {
  const TelaConferencia({super.key, required this.consultar});

  /// Consulta a chave no NEXFIS: devolve {status, dados}.
  final Future<Map<String, dynamic>> Function(String chave) consultar;

  @override
  State<TelaConferencia> createState() => _TelaConferenciaState();
}

class _TelaConferenciaState extends State<TelaConferencia> {
  final MobileScannerController camera = MobileScannerController(
    formats: const [BarcodeFormat.qrCode, BarcodeFormat.code128],
  );
  final List<_Item> itens = [];

  Future<void> encontrado(BarcodeCapture captura) async {
    for (final codigo in captura.barcodes) {
      final chave = chaveDoCodigo(codigo.rawValue);
      if (chave == null) continue;
      if (itens.any((item) => item.chave == chave)) continue;
      final item = _Item(chave);
      setState(() => itens.insert(0, item));
      HapticFeedback.mediumImpact();
      await consultar(item);
    }
  }

  Future<void> consultar(_Item item) async {
    ResultadoCupom resultado;
    try {
      final resposta = await widget.consultar(item.chave);
      resultado = resultadoDoCupom(
        resposta['status'] as int? ?? 0,
        Map<String, dynamic>.from(resposta['dados'] as Map? ?? {}),
      );
    } catch (_) {
      resultado = const ResultadoCupom(Situacao.erro, 'Não foi possível consultar', 'Toque para tentar de novo');
    }
    if (!mounted) return;
    setState(() => item.resultado = resultado);
    if (resultado.situacao != Situacao.bateu && resultado.situacao != Situacao.semRelatorio) {
      HapticFeedback.heavyImpact();
    }
  }

  int contar(Set<Situacao> situacoes) => itens.where((item) => situacoes.contains(item.resultado.situacao)).length;

  String resumo() {
    final linhas = itens.reversed.map((item) => '${item.resultado.titulo} — ${item.chave}').join('\n');
    return 'Conferência de cupons NEXFIS (${itens.length})\n'
        'OK: ${contar({Situacao.bateu, Situacao.semRelatorio})} · '
        'Atenção: ${contar({Situacao.diferente, Situacao.conferir})} · '
        'Problema: ${contar({Situacao.foraDoRelatorio, Situacao.naoEncontrada, Situacao.erro})}\n\n$linhas';
  }

  @override
  void dispose() {
    camera.dispose();
    super.dispose();
  }

  Widget contador(String rotulo, int valor, Color cor) => Expanded(
        child: Column(
          children: [
            Text('$valor', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: cor)),
            Text(rotulo, style: const TextStyle(fontSize: 12, color: Colors.white70)),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Conferir cupons'),
        backgroundColor: fundo,
        actions: [
          if (itens.isNotEmpty)
            IconButton(
              tooltip: 'Copiar a lista',
              icon: const Icon(Icons.copy_all),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: resumo()));
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Lista copiada.')));
              },
            ),
          if (itens.isNotEmpty)
            IconButton(
              tooltip: 'Limpar a lista',
              icon: const Icon(Icons.delete_sweep_outlined),
              onPressed: () => setState(itens.clear),
            ),
        ],
      ),
      body: Column(
        children: [
          SizedBox(
            height: 260,
            child: Stack(
              fit: StackFit.expand,
              children: [
                MobileScanner(controller: camera, onDetect: encontrado),
                Center(
                  child: Container(
                    width: 200,
                    height: 200,
                    decoration: BoxDecoration(
                      border: Border.all(color: laranja, width: 3),
                      borderRadius: BorderRadius.circular(18),
                    ),
                  ),
                ),
                const Positioned(
                  left: 0,
                  right: 0,
                  bottom: 10,
                  child: Text(
                    'Aponte para um cupom de cada vez',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.white, shadows: [Shadow(blurRadius: 6)]),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Row(
              children: [
                contador('Lidos', itens.length, Colors.white),
                contador('OK', contar({Situacao.bateu, Situacao.semRelatorio}), _cores[Situacao.bateu]!),
                contador('Atenção', contar({Situacao.diferente, Situacao.conferir}), _cores[Situacao.diferente]!),
                contador(
                  'Problema',
                  contar({Situacao.foraDoRelatorio, Situacao.naoEncontrada, Situacao.erro}),
                  _cores[Situacao.naoEncontrada]!,
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: itens.isEmpty
                ? const Center(
                    child: Padding(
                      padding: EdgeInsets.all(24),
                      child: Text(
                        'Os cupons lidos aparecem aqui, com a situação de cada um no NEXFIS.',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: Colors.white60),
                      ),
                    ),
                  )
                : ListView.separated(
                    itemCount: itens.length,
                    separatorBuilder: (_, __) => const Divider(height: 1, indent: 64),
                    itemBuilder: (context, indice) {
                      final item = itens[indice];
                      final r = item.resultado;
                      return ListTile(
                        leading: r.situacao == Situacao.consultando
                            ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))
                            : Icon(_icones[r.situacao], color: _cores[r.situacao]),
                        title: Text(r.titulo, style: TextStyle(color: _cores[r.situacao], fontWeight: FontWeight.w600)),
                        subtitle: Text(
                          [if (r.detalhe.isNotEmpty) r.detalhe, '…${item.chave.substring(25)}'].join('\n'),
                          style: const TextStyle(fontSize: 12.5),
                        ),
                        isThreeLine: r.detalhe.isNotEmpty,
                        onTap: () {
                          if (r.situacao == Situacao.erro) {
                            setState(() => item.resultado = const ResultadoCupom(Situacao.consultando, 'Consultando…'));
                            consultar(item);
                          } else if (r.situacao != Situacao.consultando) {
                            // Fecha e abre a nota completa no portal.
                            Navigator.of(context).pop(item.chave);
                          }
                        },
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
