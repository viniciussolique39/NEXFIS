// NEXFIS no celular: abre o portal do NEXFIS (rede de casa) e lê o QR Code dos cupons.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import 'bloqueio.dart';
import 'conferencia.dart';
import 'recursos.dart';

const laranja = Color(0xFFFF8906);
const fundo = Color(0xFF0B0F17);
const chaveEndereco = 'nexfis.endereco';
const portaPadrao = 4110;

/// Canal com a parte Android (MainActivity.kt / Notificacoes.kt): notificações, digital,
/// arquivos, atalhos e atualização do app.
const canalNotificacoes = MethodChannel('nexfis/notificacoes');

/// Link de uma notificação ("validacao:<id>") vira o endereço que abre os resultados.
Uri? enderecoDoLink(Uri base, String? link) {
  final id = RegExp(r'^validacao:([0-9a-fA-F-]{36})$').firstMatch(link ?? '')?.group(1);
  return id == null ? null : base.replace(path: '/', fragment: 'validacao=$id');
}

/// Aceita "192.168.0.15", "192.168.0.15:4110" ou "http://192.168.0.15:4110/" e devolve
/// o endereço normalizado (http://host:porta), ou null se não for um endereço válido.
Uri? normalizarEndereco(String texto) {
  var valor = texto.trim();
  if (valor.isEmpty) return null;
  if (!valor.contains('://')) valor = 'http://$valor';
  final uri = Uri.tryParse(valor);
  if (uri == null || uri.host.isEmpty || uri.scheme != 'http') return null;
  return Uri(scheme: 'http', host: uri.host, port: uri.hasPort ? uri.port : portaPadrao);
}

/// Primeira sequência de 44 dígitos (a chave de acesso) dentro do conteúdo lido.
String? chaveDoCodigo(String? conteudo) {
  if (conteudo == null) return null;
  return RegExp(r'\d{44}').firstMatch(conteudo.replaceAll(RegExp(r'[\s.\-/]'), ''))?.group(0);
}

/// Confere se o NEXFIS responde no endereço. Devolve null quando está tudo certo.
Future<String?> testarConexao(Uri base) async {
  final cliente = HttpClient()..connectionTimeout = const Duration(seconds: 5);
  try {
    final pedido = await cliente.getUrl(base.replace(path: '/api/health'));
    final resposta = await pedido.close().timeout(const Duration(seconds: 6));
    final corpo = await resposta.transform(utf8.decoder).join();
    if (resposta.statusCode == 403) {
      return 'O NEXFIS recusou o acesso pela rede. No computador, rode a etapa "rede-local" do instalador.';
    }
    if (resposta.statusCode != 200 || (jsonDecode(corpo) as Map)['ok'] != true) {
      return 'O endereço respondeu, mas não parece ser o NEXFIS.';
    }
    return null;
  } on TimeoutException {
    return 'O computador não respondeu. Confira se o celular está no mesmo Wi-Fi e se o NEXFIS está ligado.';
  } on SocketException {
    return 'Não foi possível conectar. Confira o endereço e se o celular está no mesmo Wi-Fi do computador.';
  } catch (_) {
    return 'Não foi possível conectar a esse endereço.';
  } finally {
    cliente.close(force: true);
  }
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  Bloqueio.instancia.iniciar();
  runApp(const NexfisApp());
}

class NexfisApp extends StatefulWidget {
  const NexfisApp({super.key});

  @override
  State<NexfisApp> createState() => _NexfisAppState();
}

class _NexfisAppState extends State<NexfisApp> {
  late final AppLifecycleListener ciclo;

  @override
  void initState() {
    super.initState();
    // Saiu do app por mais de 1 minuto: pede a digital de novo (se estiver ligada).
    ciclo = AppLifecycleListener(onHide: Bloqueio.instancia.saiu, onShow: Bloqueio.instancia.voltou);
  }

  @override
  void dispose() {
    ciclo.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      builder: (context, filho) => ValueListenableBuilder<bool>(
        valueListenable: Bloqueio.instancia.bloqueado,
        builder: (context, bloqueado, _) => Stack(
          children: [
            if (filho != null) filho,
            if (bloqueado) const Positioned.fill(child: TelaBloqueio()),
          ],
        ),
      ),
      title: 'NEXFIS',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorSchemeSeed: laranja,
        brightness: Brightness.dark,
        scaffoldBackgroundColor: fundo,
      ),
      home: const TelaInicio(),
    );
  }
}

/// Abre o portal se já existe um endereço salvo; senão, pede o endereço.
class TelaInicio extends StatefulWidget {
  const TelaInicio({super.key});

  @override
  State<TelaInicio> createState() => _TelaInicioState();
}

class _TelaInicioState extends State<TelaInicio> {
  late final Future<String?> endereco = SharedPreferencesAsync().getString(chaveEndereco);

  @override
  void initState() {
    super.initState();
    mostrarUltimoErro();
  }

  /// Se o app fechou sozinho da última vez, mostra o erro para mandar ao suporte.
  Future<void> mostrarUltimoErro() async {
    String? erro;
    try {
      erro = await canalNotificacoes.invokeMethod<String>('ultimoErro');
    } catch (_) {}
    if (erro == null || erro.isEmpty || !mounted) return;
    await showDialog<void>(
      context: context,
      builder: (contexto) => AlertDialog(
        title: const Text('O app fechou sozinho da última vez'),
        content: SingleChildScrollView(
          child: SelectableText(erro!, style: const TextStyle(fontSize: 11, fontFamily: 'monospace')),
        ),
        actions: [
          TextButton(
            onPressed: () => Clipboard.setData(ClipboardData(text: erro!)),
            child: const Text('Copiar'),
          ),
          FilledButton(onPressed: () => Navigator.pop(contexto), child: const Text('OK')),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<String?>(
      future: endereco,
      builder: (context, salvo) {
        if (salvo.connectionState != ConnectionState.done) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        final base = salvo.data == null ? null : normalizarEndereco(salvo.data!);
        return base == null ? const TelaConexao() : TelaPortal(base: base);
      },
    );
  }
}

class TelaConexao extends StatefulWidget {
  const TelaConexao({super.key, this.atual});

  final Uri? atual;

  @override
  State<TelaConexao> createState() => _TelaConexaoState();
}

class _TelaConexaoState extends State<TelaConexao> {
  late final TextEditingController campo = TextEditingController(
    text: widget.atual == null ? '' : '${widget.atual!.host}:${widget.atual!.port}',
  );
  bool testando = false;
  String? erro;

  Future<void> conectar() async {
    final base = normalizarEndereco(campo.text);
    if (base == null) {
      setState(() => erro = 'Digite o endereço que o computador mostrou, por exemplo 192.168.0.15:4110.');
      return;
    }
    setState(() {
      testando = true;
      erro = null;
    });
    final problema = await testarConexao(base);
    if (!mounted) return;
    if (problema != null) {
      setState(() {
        testando = false;
        erro = problema;
      });
      return;
    }
    await SharedPreferencesAsync().setString(chaveEndereco, base.toString());
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => TelaPortal(base: base)),
      (_) => false,
    );
  }

  @override
  void dispose() {
    campo.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tema = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 72,
                      height: 72,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: laranja, borderRadius: BorderRadius.circular(18)),
                      child: const Text(
                        'N',
                        style: TextStyle(fontSize: 38, fontWeight: FontWeight.w800, color: Colors.black),
                      ),
                    ),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    'Conectar ao NEXFIS',
                    textAlign: TextAlign.center,
                    style: tema.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    'No computador, rode a etapa "rede-local" do instalador e digite aqui o endereço que ela mostrar. '
                    'O celular precisa estar no mesmo Wi-Fi.',
                    textAlign: TextAlign.center,
                    style: tema.textTheme.bodyMedium?.copyWith(color: Colors.white70),
                  ),
                  const SizedBox(height: 28),
                  TextField(
                    controller: campo,
                    keyboardType: TextInputType.url,
                    autocorrect: false,
                    enabled: !testando,
                    onSubmitted: (_) => conectar(),
                    decoration: const InputDecoration(
                      labelText: 'Endereço do computador',
                      hintText: '192.168.0.15:4110',
                      prefixIcon: Icon(Icons.computer),
                      border: OutlineInputBorder(),
                    ),
                  ),
                  if (erro != null) ...[
                    const SizedBox(height: 12),
                    Text(erro!, style: TextStyle(color: tema.colorScheme.error)),
                  ],
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: testando ? null : conectar,
                    icon: testando
                        ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.link),
                    label: Text(testando ? 'Testando a conexão…' : 'Conectar'),
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(50)),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class TelaPortal extends StatefulWidget {
  const TelaPortal({super.key, required this.base});

  final Uri base;

  @override
  State<TelaPortal> createState() => _TelaPortalState();
}

class _TelaPortalState extends State<TelaPortal> {
  late final WebViewController web;
  bool carregando = true;
  bool semConexao = false;

  /// A pessoa já entrou no portal? Os botões flutuantes só aparecem depois do login
  /// (na tela de login eles ficariam por cima do botão "Entrar").
  bool logado = false;

  /// Avisa o app quando a tela de login do portal abre ou fecha.
  static const _observarLogin = '''
    (() => {
      const tela = document.getElementById('nexfisAuthOverlay');
      const avisar = () => NexfisApp.postMessage(JSON.stringify({evento: 'login', logado: !tela || tela.hidden}));
      if (tela && !window.__nexfisObservaLogin) {
        window.__nexfisObservaLogin = true;
        new MutationObserver(avisar).observe(tela, {attributes: true, attributeFilter: ['hidden']});
      }
      avisar();
    })();
  ''';

  @override
  void initState() {
    super.initState();
    web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(fundo)
      ..setNavigationDelegate(
        NavigationDelegate(
          onPageStarted: (_) => setState(() {
            carregando = true;
            semConexao = false;
          }),
          onPageFinished: (_) {
            setState(() => carregando = false);
            web.runJavaScript(_observarLogin).catchError((_) {});
            paginaPronta();
          },
          onWebResourceError: (erro) {
            if (erro.isForMainFrame ?? true) {
              setState(() {
                carregando = false;
                semConexao = true;
              });
            }
          },
          // Só o próprio NEXFIS abre dentro do app.
          onNavigationRequest: (pedido) {
            final destino = Uri.tryParse(pedido.url);
            final mesmoServidor = destino != null &&
                destino.host == widget.base.host &&
                destino.port == widget.base.port;
            return mesmoServidor ? NavigationDecision.navigate : NavigationDecision.prevent;
          },
        ),
      )
      ..addJavaScriptChannel('NexfisApp', onMessageReceived: (mensagem) {
        try {
          final dados = Map<String, dynamic>.from(jsonDecode(mensagem.message) as Map);
          if (dados['evento'] == 'login') {
            if (mounted) setState(() => logado = dados['logado'] == true);
            return;
          }
          final espera = respostasPortal.remove(dados['id']);
          if (espera != null && !espera.isCompleted) espera.complete(dados);
        } catch (_) {}
      })
      ..setOnJavaScriptAlertDialog((pedido) async {
        if (!mounted) return;
        await showDialog<void>(
          context: context,
          builder: (contexto) => AlertDialog(
            content: Text(pedido.message),
            actions: [TextButton(onPressed: () => Navigator.pop(contexto), child: const Text('OK'))],
          ),
        );
      })
      ..setOnJavaScriptConfirmDialog((pedido) async {
        if (!mounted) return false;
        final ok = await showDialog<bool>(
          context: context,
          builder: (contexto) => AlertDialog(
            content: Text(pedido.message),
            actions: [
              TextButton(onPressed: () => Navigator.pop(contexto, false), child: const Text('Cancelar')),
              FilledButton(onPressed: () => Navigator.pop(contexto, true), child: const Text('OK')),
            ],
          ),
        );
        return ok ?? false;
      })
      ..loadRequest(widget.base);
    // Botões de escolher arquivo da página (XMLs, relatório, backup) abrem o seletor do Android.
    final plataforma = web.platform;
    if (plataforma is AndroidWebViewController) {
      plataforma.setOnShowFileSelector(escolherArquivos);
    }
    // Notificação tocada, atalho do ícone ou arquivos compartilhados com o NEXFIS.
    canalNotificacoes.setMethodCallHandler((chamada) async {
      if (chamada.method == 'abrirLink') abrirLink(chamada.arguments as String?);
      if (chamada.method == 'compartilhado') receber(chamada.arguments);
    });
    canalNotificacoes.invokeMethod<String>('linkInicial').then(abrirLink).catchError((_) {});
    canalNotificacoes.invokeMethod<Object?>('compartilhadoInicial').then(receber).catchError((_) {});
  }

  /// Pedidos à API feitos pelo portal, esperando a resposta (ver [pedirAoPortal]).
  final Map<Object?, Completer<Map<String, dynamic>>> respostasPortal = {};
  int proximoPedido = 0;

  /// Ações que esperam a página terminar de carregar.
  final List<Future<void> Function()> aoCarregar = [];
  bool verificouVersao = false;

  /// Arquivos recebidos de outro app, à espera do botão "Adicionar" na página.
  final List<String> recebidosXml = [];
  final List<String> recebidosRelatorio = [];

  void quandoPronto(Future<void> Function() acao) {
    if (!carregando && !semConexao) {
      acao();
    } else {
      aoCarregar.add(acao);
    }
  }

  void paginaPronta() {
    final acoes = [...aoCarregar];
    aoCarregar.clear();
    for (final acao in acoes) {
      acao();
    }
    if (!verificouVersao) {
      verificouVersao = true;
      verificarVersao();
    }
  }

  void abrirLink(String? link) {
    if (link == null || !mounted) return;
    final destino = enderecoDoLink(widget.base, link);
    if (destino != null) {
      web.loadRequest(destino);
    } else if (link == 'atalho:cupom') {
      WidgetsBinding.instance.addPostFrameCallback((_) => lerCupom());
    } else if (link == 'atalho:conferir') {
      WidgetsBinding.instance.addPostFrameCallback((_) => conferir());
    } else if (link == 'atalho:historico') {
      quandoPronto(() => web.runJavaScript("typeof page === 'function' && page('historico');"));
    }
  }

  /// Arquivos ou texto compartilhados com o NEXFIS (WhatsApp, e-mail, gerenciador de arquivos).
  void receber(Object? recebido) {
    if (recebido is! Map || !mounted) return;
    final texto = recebido['texto'] as String?;
    final chave = chaveDoCodigo(texto);
    final arquivos = (recebido['arquivos'] as List? ?? const []).whereType<Map>().toList();
    if (arquivos.isEmpty) {
      if (chave != null) {
        quandoPronto(() => web.runJavaScript(
              'window.nexfisConsultarNota && window.nexfisConsultarNota(${jsonEncode(chave)});',
            ));
      }
      return;
    }
    final nomes = <String, List<String>>{'xml': [], 'relatorio': [], 'ignorados': []};
    recebidosXml.clear();
    recebidosRelatorio.clear();
    for (final arquivo in arquivos) {
      final nome = (arquivo['nome'] ?? 'arquivo').toString();
      final uri = arquivo['uri']?.toString();
      final grupo = grupoDoArquivo(nome);
      if (uri == null || grupo == null) {
        nomes['ignorados']!.add(nome);
      } else {
        (grupo == 'xml' ? recebidosXml : recebidosRelatorio).add(uri);
        nomes[grupo]!.add(nome);
      }
    }
    quandoPronto(() => web.runJavaScript(
          'window.nexfisAppRecebido && window.nexfisAppRecebido(${jsonEncode(nomes)});',
        ));
  }

  /// O seletor de arquivos da página: entrega os arquivos recebidos ou abre o do Android.
  Future<List<String>> escolherArquivos(FileSelectorParams params) async {
    final aceita = params.acceptTypes.join(',').toLowerCase();
    final varios = params.mode == FileSelectorMode.openMultiple;
    final recebidos = aceita.contains('.xml')
        ? recebidosXml
        : (aceita.contains('.pdf') || aceita.contains('.csv'))
            ? recebidosRelatorio
            : <String>[];
    if (recebidos.isNotEmpty) {
      final entregues = varios ? [...recebidos] : [recebidos.first];
      recebidos.clear();
      return entregues;
    }
    try {
      final escolhidos = await canalNotificacoes.invokeListMethod<String>('escolherArquivos') ?? const <String>[];
      return varios ? escolhidos : escolhidos.take(1).toList();
    } catch (_) {
      return const <String>[];
    }
  }

  /// Há uma versão mais nova do app publicada no NEXFIS? Mostra o aviso para atualizar.
  Future<void> verificarVersao() async {
    final cliente = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final instalada = await canalNotificacoes.invokeMapMethod<String, dynamic>('versaoApp');
      final pedido = await cliente.getUrl(widget.base.replace(path: '/api/app/versao'));
      final resposta = await pedido.close().timeout(const Duration(seconds: 8));
      if (resposta.statusCode != 200) return;
      final publicada = Map<String, dynamic>.from(jsonDecode(await resposta.transform(utf8.decoder).join()) as Map);
      if (!mounted || !temVersaoNova((instalada?['build'] as num?)?.toInt() ?? 0, publicada)) return;
      ScaffoldMessenger.of(context).showMaterialBanner(
        MaterialBanner(
          leading: const Icon(Icons.system_update, color: laranja),
          content: Text('Nova versão do app NEXFIS disponível (${publicada['versao']}).'),
          actions: [
            TextButton(
              onPressed: () => ScaffoldMessenger.of(context).hideCurrentMaterialBanner(),
              child: const Text('Depois'),
            ),
            FilledButton(onPressed: () => atualizarApp(publicada), child: const Text('Atualizar')),
          ],
        ),
      );
    } catch (_) {
      // Sem resposta: tenta de novo na próxima vez que o app abrir.
    } finally {
      cliente.close(force: true);
    }
  }

  Future<void> atualizarApp(Map<String, dynamic> publicada) async {
    final mensageiro = ScaffoldMessenger.of(context);
    mensageiro.hideCurrentMaterialBanner();
    mensageiro.showSnackBar(
      const SnackBar(content: Text('Baixando a versão nova…'), duration: Duration(minutes: 5)),
    );
    try {
      final resultado = await canalNotificacoes.invokeMethod<String>('instalarAtualizacao', {
        'url': widget.base.replace(path: publicada['url']?.toString() ?? '/app/NEXFIS-celular.apk').toString(),
        'sha256': publicada['sha256'],
      });
      mensageiro.hideCurrentSnackBar();
      if (resultado == 'permissao') {
        mensageiro.showSnackBar(const SnackBar(
          duration: Duration(seconds: 8),
          content: Text('Permita que o NEXFIS instale apps (ligue a opção na tela que abriu), volte e toque em Atualizar de novo.'),
        ));
        verificouVersao = false;
        quandoPronto(() async {
          verificouVersao = true;
          await verificarVersao();
        });
      }
    } on PlatformException catch (erro) {
      mensageiro.hideCurrentSnackBar();
      mensageiro.showSnackBar(SnackBar(content: Text('Não foi possível atualizar: ${erro.message}')));
    }
  }

  Future<bool> estaLogado() async {
    final logado = await web.runJavaScriptReturningResult(
      "document.getElementById('nexfisAuthOverlay') ? String(document.getElementById('nexfisAuthOverlay').hidden) : 'false'",
    );
    return logado.toString().contains('true');
  }

  /// Faz uma chamada à API pelo próprio portal (com a sessão de login dele) e devolve
  /// {status, dados}.
  Future<Map<String, dynamic>> pedirAoPortal(String metodo, String caminho, [Map<String, dynamic>? corpo]) async {
    final id = ++proximoPedido;
    final espera = Completer<Map<String, dynamic>>();
    respostasPortal[id] = espera;
    final opcoes = corpo == null
        ? "{method: ${jsonEncode(metodo)}, cache: 'no-store'}"
        : "{method: ${jsonEncode(metodo)}, headers: {'Content-Type': 'application/json'}, "
            "body: ${jsonEncode(jsonEncode(corpo))}, cache: 'no-store'}";
    await web.runJavaScript('''
      fetch(${jsonEncode(caminho)}, $opcoes)
        .then(r => r.json().catch(() => ({})).then(d => NexfisApp.postMessage(JSON.stringify({id: $id, status: r.status, dados: d}))))
        .catch(e => NexfisApp.postMessage(JSON.stringify({id: $id, status: 0, dados: {error: String(e)}})));
    ''');
    try {
      return await espera.future.timeout(const Duration(seconds: 20));
    } finally {
      respostasPortal.remove(id);
    }
  }

  void notificacoes() {
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => TelaNotificacoes(portal: this)),
    );
  }

  Future<void> lerCupom() async {
    final lido = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => const TelaLeitor()),
    );
    final chave = chaveDoCodigo(lido);
    if (!mounted || chave == null) return;
    final logado = await estaLogado();
    if (!mounted) return;
    if (!logado) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Entre no NEXFIS com seu usuário e senha antes de consultar a nota.')),
      );
      return;
    }
    await web.runJavaScript(
      'window.nexfisConsultarNota && window.nexfisConsultarNota(${jsonEncode(chave)});',
    );
  }

  Future<void> conferir() async {
    if (!await estaLogado()) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Entre no NEXFIS com seu usuário e senha antes de conferir os cupons.')),
      );
      return;
    }
    if (!mounted) return;
    final chave = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => TelaConferencia(
          consultar: (chave) => pedirAoPortal('GET', '/api/notas/$chave'),
        ),
      ),
    );
    if (chave == null || !mounted) return;
    await web.runJavaScript('window.nexfisConsultarNota && window.nexfisConsultarNota(${jsonEncode(chave)});');
  }

  void opcoes() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (contexto) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.refresh),
              title: const Text('Atualizar a página'),
              onTap: () {
                Navigator.pop(contexto);
                web.reload();
              },
            ),
            ListTile(
              leading: const Icon(Icons.fact_check_outlined),
              title: const Text('Conferir vários cupons'),
              subtitle: const Text('Lê um cupom atrás do outro e mostra a situação de cada um'),
              onTap: () {
                Navigator.pop(contexto);
                conferir();
              },
            ),
            const _OpcaoDigital(),
            ListTile(
              leading: const Icon(Icons.notifications_outlined),
              title: const Text('Notificações'),
              subtitle: const Text('Avisos de validações neste celular'),
              onTap: () {
                Navigator.pop(contexto);
                notificacoes();
              },
            ),
            ListTile(
              leading: const Icon(Icons.settings_ethernet),
              title: const Text('Trocar o endereço do computador'),
              subtitle: Text('${widget.base.host}:${widget.base.port}'),
              onTap: () {
                Navigator.pop(contexto);
                trocarEndereco();
              },
            ),
          ],
        ),
      ),
    );
  }

  void trocarEndereco() {
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => TelaConexao(atual: widget.base)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Stack(
          children: [
            WebViewWidget(controller: web),
            if (carregando) const LinearProgressIndicator(minHeight: 3, color: laranja),
            if (semConexao) _SemConexao(base: widget.base, tentar: () => web.reload(), trocar: trocarEndereco),
          ],
        ),
      ),
      floatingActionButton: semConexao || !logado
          ? null
          : Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                FloatingActionButton.small(
                  heroTag: 'opcoes',
                  tooltip: 'Opções',
                  onPressed: opcoes,
                  child: const Icon(Icons.more_horiz),
                ),
                const SizedBox(height: 12),
                FloatingActionButton.extended(
                  heroTag: 'cupom',
                  onPressed: lerCupom,
                  backgroundColor: laranja,
                  foregroundColor: Colors.black,
                  icon: const Icon(Icons.qr_code_scanner),
                  label: const Text('Ler cupom', style: TextStyle(fontWeight: FontWeight.w700)),
                ),
              ],
            ),
    );
  }
}

/// Liga e desliga as notificações deste celular.
class TelaNotificacoes extends StatefulWidget {
  const TelaNotificacoes({super.key, required this.portal});

  final _TelaPortalState portal;

  @override
  State<TelaNotificacoes> createState() => _TelaNotificacoesState();
}

class _TelaNotificacoesState extends State<TelaNotificacoes> with WidgetsBindingObserver {
  bool? ativa;
  bool bateriaLivre = true;
  int ultimaConsulta = 0;
  String? ultimoResultado;
  bool ocupado = false;
  String? mensagem;
  bool mensagemErro = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    atualizar();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Voltou da tela de bateria do Android ou do "Verificar agora": mostra o estado novo.
  @override
  void didChangeAppLifecycleState(AppLifecycleState estado) {
    if (estado == AppLifecycleState.resumed) atualizar();
  }

  Future<void> atualizar() async {
    final status = await canalNotificacoes.invokeMapMethod<String, dynamic>('status');
    final mesmoComputador = status?['endereco'] == widget.portal.widget.base.toString();
    if (!mounted) return;
    setState(() {
      ativa = status?['ativa'] == true && mesmoComputador;
      bateriaLivre = status?['bateriaLivre'] != false;
      ultimaConsulta = (status?['ultimaConsulta'] as num?)?.toInt() ?? 0;
      ultimoResultado = status?['ultimoResultado'] as String?;
    });
  }

  String descreverUltimaConsulta() {
    if (ultimaConsulta == 0) return 'Ainda não consultou o NEXFIS em segundo plano.';
    final minutos = DateTime.now().difference(DateTime.fromMillisecondsSinceEpoch(ultimaConsulta)).inMinutes;
    final quando = minutos < 1 ? 'agora há pouco' : minutos < 60 ? 'há $minutos min' : 'há ${minutos ~/ 60} h';
    return 'Última consulta ao NEXFIS: $quando (${ultimoResultado ?? '—'}).';
  }

  void avisar(String texto, {bool erro = false}) {
    if (mounted) {
      setState(() {
        mensagem = texto;
        mensagemErro = erro;
      });
    }
  }

  Future<void> ativar() async {
    setState(() {
      ocupado = true;
      mensagem = null;
    });
    try {
      final permitida = await canalNotificacoes.invokeMethod<bool>('pedirPermissao') ?? false;
      if (!permitida) {
        avisar(
          'O Android não permitiu as notificações. Libere em Configurações do celular › Apps › NEXFIS › Notificações.',
          erro: true,
        );
        return;
      }
      if (!await widget.portal.estaLogado()) {
        avisar('Entre no NEXFIS com seu usuário e senha e tente de novo.', erro: true);
        return;
      }
      // Já estava ligada (ou ligada para outro computador): o token antigo é cortado antes.
      await canalNotificacoes.invokeMethod('desligar');
      final nome = await canalNotificacoes.invokeMethod<String>('aparelho') ?? 'Celular';
      final resposta = await widget.portal.pedirAoPortal('POST', '/api/dispositivos', {'nome': nome});
      final dados = Map<String, dynamic>.from(resposta['dados'] as Map? ?? {});
      if (resposta['status'] != 201 || dados['token'] is! String) {
        avisar(dados['error']?.toString() ?? 'O NEXFIS não aceitou o pedido. Tente de novo.', erro: true);
        return;
      }
      await canalNotificacoes.invokeMethod('ativar', {
        'endereco': widget.portal.widget.base.toString(),
        'token': dados['token'],
        'cursor': dados['cursor'] ?? 0,
      });
      avisar('Pronto! Este celular vai receber os avisos do NEXFIS.');
    } on TimeoutException {
      avisar('O NEXFIS demorou para responder. Confira a conexão e tente de novo.', erro: true);
    } catch (e) {
      avisar('Não foi possível ligar as notificações: $e', erro: true);
    } finally {
      if (mounted) setState(() => ocupado = false);
      await atualizar();
    }
  }

  Future<void> desligar() async {
    setState(() => ocupado = true);
    await canalNotificacoes.invokeMethod('desligar');
    avisar('Notificações desligadas neste celular.');
    if (mounted) setState(() => ocupado = false);
    await atualizar();
  }

  Future<void> verificar() async {
    await canalNotificacoes.invokeMethod('verificarAgora');
    avisar('Consultando o NEXFIS… Se houver novidades, elas aparecem em alguns segundos.');
    await Future<void>.delayed(const Duration(seconds: 5));
    await atualizar();
  }

  @override
  Widget build(BuildContext context) {
    final tema = Theme.of(context);
    final ligada = ativa == true;
    return Scaffold(
      appBar: AppBar(title: const Text('Notificações'), backgroundColor: fundo),
      body: ativa == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Row(
                  children: [
                    Icon(
                      ligada ? Icons.notifications_active : Icons.notifications_off_outlined,
                      size: 40,
                      color: ligada ? laranja : Colors.white54,
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Text(
                        ligada ? 'Ligadas neste celular' : 'Desligadas neste celular',
                        style: tema.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                const Text(
                  'Você recebe um aviso quando uma validação termina, com o resumo do que precisa de atenção. '
                  'Administradores também recebem alertas de segurança (senha errada, celular novo, backup restaurado).\n\n'
                  'O celular consulta o NEXFIS a cada 15 minutos, mais ou menos, e só quando está no Wi-Fi de casa. '
                  'Com a tela bloqueada, o Android pode atrasar a consulta para economizar bateria. '
                  'Os avisos não trazem dados das notas.',
                  style: TextStyle(color: Colors.white70, height: 1.4),
                ),
                const SizedBox(height: 24),
                if (mensagem != null) ...[
                  Text(mensagem!, style: TextStyle(color: mensagemErro ? tema.colorScheme.error : Colors.greenAccent)),
                  const SizedBox(height: 16),
                ],
                if (!ligada)
                  FilledButton.icon(
                    onPressed: ocupado ? null : ativar,
                    icon: ocupado
                        ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.notifications_active),
                    label: const Text('Ligar as notificações'),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(50),
                      backgroundColor: laranja,
                      foregroundColor: Colors.black,
                    ),
                  )
                else ...[
                  Text(descreverUltimaConsulta(), style: const TextStyle(color: Colors.white60, fontSize: 13)),
                  const SizedBox(height: 14),
                  if (!bateriaLivre) ...[
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: const Color(0x22FBB315),
                        border: Border.all(color: const Color(0x66FBB315)),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Text(
                            'O Android está economizando bateria do NEXFIS, e por isso os avisos podem não chegar '
                            'com o celular bloqueado.',
                            style: TextStyle(height: 1.35),
                          ),
                          const SizedBox(height: 10),
                          FilledButton.icon(
                            onPressed: () => canalNotificacoes.invokeMethod('liberarBateria'),
                            icon: const Icon(Icons.battery_charging_full),
                            label: const Text('Permitir em segundo plano'),
                            style: FilledButton.styleFrom(backgroundColor: const Color(0xFFFBB315), foregroundColor: Colors.black),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                  ],
                  OutlinedButton.icon(
                    onPressed: ocupado ? null : verificar,
                    icon: const Icon(Icons.sync),
                    label: const Text('Verificar agora'),
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  ),
                  const SizedBox(height: 10),
                  TextButton.icon(
                    onPressed: ocupado ? null : desligar,
                    icon: const Icon(Icons.notifications_off_outlined),
                    label: const Text('Desligar neste celular'),
                  ),
                ],
              ],
            ),
    );
  }
}

/// Liga/desliga "Pedir digital ao abrir" no menu de opções.
class _OpcaoDigital extends StatefulWidget {
  const _OpcaoDigital();

  @override
  State<_OpcaoDigital> createState() => _OpcaoDigitalState();
}

class _OpcaoDigitalState extends State<_OpcaoDigital> {
  bool ocupado = false;

  Future<void> trocar(bool valor) async {
    setState(() => ocupado = true);
    final erro = await Bloqueio.instancia.definir(valor);
    if (!mounted) return;
    setState(() => ocupado = false);
    if (erro != null) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(erro)));
  }

  @override
  Widget build(BuildContext context) {
    return SwitchListTile(
      secondary: const Icon(Icons.fingerprint),
      title: const Text('Pedir digital ao abrir'),
      subtitle: const Text('Também ao voltar depois de 1 minuto fora do app'),
      value: Bloqueio.instancia.ligado,
      onChanged: ocupado ? null : trocar,
    );
  }
}

class _SemConexao extends StatelessWidget {
  const _SemConexao({required this.base, required this.tentar, required this.trocar});

  final Uri base;
  final VoidCallback tentar;
  final VoidCallback trocar;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: fundo,
      padding: const EdgeInsets.all(28),
      alignment: Alignment.center,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.wifi_off, size: 56, color: Colors.white54),
          const SizedBox(height: 16),
          Text(
            'Sem conexão com o NEXFIS',
            style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 10),
          Text(
            'O computador ${base.host}:${base.port} não respondeu. Confira se o celular está no mesmo Wi-Fi '
            'e se o computador está ligado.',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white70),
          ),
          const SizedBox(height: 22),
          FilledButton.icon(onPressed: tentar, icon: const Icon(Icons.refresh), label: const Text('Tentar de novo')),
          const SizedBox(height: 8),
          TextButton(onPressed: trocar, child: const Text('Trocar o endereço')),
        ],
      ),
    );
  }
}

/// Câmera para o QR Code do cupom (NFC-e) ou o código de barras do DANFE.
class TelaLeitor extends StatefulWidget {
  const TelaLeitor({super.key});

  @override
  State<TelaLeitor> createState() => _TelaLeitorState();
}

class _TelaLeitorState extends State<TelaLeitor> {
  final MobileScannerController camera = MobileScannerController(
    formats: const [BarcodeFormat.qrCode, BarcodeFormat.code128],
  );
  bool terminou = false;

  void encontrado(BarcodeCapture captura) {
    if (terminou) return;
    for (final codigo in captura.barcodes) {
      final valor = codigo.rawValue;
      if (chaveDoCodigo(valor) != null) {
        terminou = true;
        Navigator.of(context).pop(valor);
        return;
      }
    }
  }

  Future<void> digitar() async {
    final campo = TextEditingController();
    final valor = await showDialog<String>(
      context: context,
      builder: (contexto) => AlertDialog(
        title: const Text('Digitar a chave de acesso'),
        content: TextField(
          controller: campo,
          keyboardType: TextInputType.number,
          autofocus: true,
          maxLength: 60,
          decoration: const InputDecoration(hintText: '44 números da chave'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(contexto), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(contexto, campo.text), child: const Text('Consultar')),
        ],
      ),
    );
    campo.dispose();
    if (!mounted || valor == null) return;
    if (chaveDoCodigo(valor) == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('A chave de acesso tem 44 números.')),
      );
      return;
    }
    terminou = true;
    Navigator.of(context).pop(valor);
  }

  @override
  void dispose() {
    camera.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(title: const Text('Ler cupom'), backgroundColor: Colors.black),
      body: Stack(
        fit: StackFit.expand,
        children: [
          MobileScanner(controller: camera, onDetect: encontrado),
          Center(
            child: Container(
              width: 260,
              height: 260,
              decoration: BoxDecoration(
                border: Border.all(color: laranja, width: 3),
                borderRadius: BorderRadius.circular(20),
              ),
            ),
          ),
          Positioned(
            left: 24,
            right: 24,
            bottom: 32,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'Aponte para o QR Code do cupom ou para o código de barras do DANFE.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white, fontSize: 15),
                ),
                const SizedBox(height: 14),
                OutlinedButton.icon(
                  onPressed: digitar,
                  icon: const Icon(Icons.keyboard),
                  label: const Text('Digitar a chave'),
                  style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
