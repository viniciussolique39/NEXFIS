// Abrir o app com a digital (ou rosto / bloqueio de tela do celular).
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'main.dart';

const chaveDigital = 'nexfis.digital';

/// Tempo fora do app que exige a digital de novo ao voltar.
const tempoParaBloquear = Duration(minutes: 1);

class Bloqueio {
  Bloqueio._();
  static final instancia = Bloqueio._();

  final bloqueado = ValueNotifier<bool>(false);
  bool ligado = false;
  bool _autenticando = false;
  DateTime? _saiuEm;

  Future<void> iniciar() async {
    ligado = await SharedPreferencesAsync().getBool(chaveDigital) ?? false;
    if (ligado) {
      bloqueado.value = true;
      await desbloquear();
    }
  }

  void saiu() {
    if (!_autenticando) _saiuEm ??= DateTime.now();
  }

  void voltou() {
    final saiuEm = _saiuEm;
    _saiuEm = null;
    if (!ligado || _autenticando || saiuEm == null) return;
    if (DateTime.now().difference(saiuEm) >= tempoParaBloquear) {
      bloqueado.value = true;
      desbloquear();
    }
  }

  Future<bool> autenticar() async {
    if (_autenticando) return false;
    _autenticando = true;
    try {
      return await canalNotificacoes.invokeMethod<bool>('autenticar') ?? false;
    } catch (_) {
      return false;
    } finally {
      _autenticando = false;
      _saiuEm = null;
    }
  }

  Future<void> desbloquear() async {
    if (await autenticar()) bloqueado.value = false;
  }

  /// Liga ou desliga. Para ligar, a pessoa confirma a digital antes.
  Future<String?> definir(bool valor) async {
    if (valor) {
      final disponivel = await canalNotificacoes.invokeMethod<bool>('biometriaDisponivel') ?? false;
      if (!disponivel) {
        return 'Este celular não tem digital, rosto ou bloqueio de tela configurado. '
            'Configure em Configurações do Android › Segurança.';
      }
      if (!await autenticar()) return 'A confirmação foi cancelada.';
    }
    ligado = valor;
    await SharedPreferencesAsync().setBool(chaveDigital, valor);
    return null;
  }
}

/// Tela que cobre o app enquanto ele está bloqueado.
class TelaBloqueio extends StatelessWidget {
  const TelaBloqueio({super.key});

  @override
  Widget build(BuildContext context) {
    return Material(
      color: fundo,
      child: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 84,
                  height: 84,
                  decoration: BoxDecoration(color: laranja, borderRadius: BorderRadius.circular(24)),
                  alignment: Alignment.center,
                  child: const Text(
                    'N',
                    style: TextStyle(fontSize: 46, fontWeight: FontWeight.w900, color: fundo),
                  ),
                ),
                const SizedBox(height: 24),
                const Text('NEXFIS bloqueado', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
                const SizedBox(height: 8),
                const Text(
                  'Use a digital, o rosto ou o bloqueio de tela para entrar.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white70),
                ),
                const SizedBox(height: 28),
                FilledButton.icon(
                  onPressed: Bloqueio.instancia.desbloquear,
                  icon: const Icon(Icons.fingerprint),
                  label: const Text('Desbloquear'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(220, 50),
                    backgroundColor: laranja,
                    foregroundColor: Colors.black,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
