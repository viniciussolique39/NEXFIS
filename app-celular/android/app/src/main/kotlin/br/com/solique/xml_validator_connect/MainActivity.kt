package br.com.solique.xml_validator_connect

import android.Manifest
import android.content.Intent
import android.content.pm.PackageInfo
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Tela do app. Além do Flutter, cuida de: notificações, digital, seletor de arquivos,
 * arquivos compartilhados com o NEXFIS, atalhos do ícone e atualização do app.
 */
class MainActivity : FlutterFragmentActivity() {
    private var canal: MethodChannel? = null
    private var linkPendente: String? = null
    private var compartilhadoPendente: Map<String, Any?>? = null
    private var respostaPermissao: MethodChannel.Result? = null
    private var respostaArquivos: MethodChannel.Result? = null

    private val pedirNotificacoes =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { concedida ->
            respostaPermissao?.success(concedida)
            respostaPermissao = null
        }

    private val escolherDocumentos =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            respostaArquivos?.success(uris.map { it.toString() })
            respostaArquivos = null
        }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        linkPendente = intent?.getStringExtra(Notificacoes.EXTRA_LINK)
        compartilhadoPendente = lerCompartilhado(intent)
        val novoCanal = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "nexfis/notificacoes")
        canal = novoCanal
        novoCanal.setMethodCallHandler { chamada, resposta ->
            // Qualquer falha volta para a tela com o detalhe (em vez de "MissingPluginException").
            try {
                atender(chamada, resposta)
            } catch (erro: Throwable) {
                val pilha = android.util.Log.getStackTraceString(erro).take(3000)
                resposta.error("falha", "${erro.javaClass.name}: ${erro.message}", pilha)
            }
        }
    }

    private fun atender(chamada: MethodCall, resposta: MethodChannel.Result) {
        when (chamada.method) {
            // Notificações ------------------------------------------------------------
            "status" -> resposta.success(
                mapOf(
                    "ativa" to Notificacoes.ativa(this),
                    "permitida" to Notificacoes.permitida(this),
                    "endereco" to Notificacoes.prefs(this).getString("endereco", null),
                    "ultimaConsulta" to Notificacoes.prefs(this).getLong("ultimaConsulta", 0L),
                    "ultimoResultado" to Notificacoes.prefs(this).getString("ultimoResultado", null),
                    "bateriaLivre" to Notificacoes.bateriaLivre(this),
                )
            )
            "liberarBateria" -> {
                // Pede ao Android para não segurar o NEXFIS em segundo plano (economia de bateria).
                @Suppress("BatteryLife")
                val pedido = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
                try {
                    startActivity(pedido)
                } catch (e: Exception) {
                    startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
                resposta.success(true)
            }
            "aparelho" -> {
                val fabricante = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
                val modelo = Build.MODEL
                resposta.success(if (modelo.startsWith(fabricante, true)) modelo else "$fabricante $modelo")
            }
            "pedirPermissao" -> {
                if (Notificacoes.permitida(this) || Build.VERSION.SDK_INT < 33) {
                    resposta.success(true)
                } else {
                    respostaPermissao?.success(false)
                    respostaPermissao = resposta
                    pedirNotificacoes.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
            "ativar" -> {
                val endereco = chamada.argument<String>("endereco")
                val token = chamada.argument<String>("token")
                val cursor = chamada.argument<Number>("cursor")?.toLong() ?: 0L
                if (endereco == null || token == null) {
                    resposta.error("dados", "Endereço ou token ausente.", null)
                } else {
                    Notificacoes.ativar(this, endereco, token, cursor)
                    Notificacoes.mostrar(
                        this,
                        3,
                        "Notificações ligadas",
                        "Você vai ser avisado aqui quando uma validação terminar no NEXFIS.",
                        null,
                    )
                    resposta.success(true)
                }
            }
            "desligar" -> {
                Notificacoes.desligar(this, true)
                resposta.success(true)
            }
            "verificarAgora" -> {
                Notificacoes.verificarAgora(this)
                resposta.success(true)
            }
            "linkInicial" -> {
                resposta.success(linkPendente)
                linkPendente = null
            }
            "ultimoErro" -> {
                val arquivo = File(filesDir, NexfisApp.ARQUIVO_ERRO)
                val texto = if (arquivo.exists()) arquivo.readText() else null
                arquivo.delete()
                resposta.success(texto)
            }

            // Digital / rosto / bloqueio de tela ------------------------------------------
            "biometriaDisponivel" ->
                resposta.success(BiometricManager.from(this).canAuthenticate(AUTENTICADORES) == BiometricManager.BIOMETRIC_SUCCESS)
            "autenticar" -> autenticar(resposta)

            // Arquivos ------------------------------------------------------------------
            "escolherArquivos" -> {
                respostaArquivos?.success(emptyList<String>())
                respostaArquivos = resposta
                escolherDocumentos.launch(arrayOf("*/*"))
            }
            "compartilhadoInicial" -> {
                resposta.success(compartilhadoPendente)
                compartilhadoPendente = null
            }

            // Atualização do app ----------------------------------------------------------
            "versaoApp" -> {
                val info = packageManager.getPackageInfo(packageName, 0)
                resposta.success(mapOf("versao" to info.versionName, "build" to codigoDaVersao(info)))
            }
            "instalarAtualizacao" -> instalarAtualizacao(chamada, resposta)

            else -> resposta.notImplemented()
        }
    }

    private fun autenticar(resposta: MethodChannel.Result) {
        if (BiometricManager.from(this).canAuthenticate(AUTENTICADORES) != BiometricManager.BIOMETRIC_SUCCESS) {
            resposta.success(false)
            return
        }
        var respondeu = false
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    if (!respondeu) resposta.success(true)
                    respondeu = true
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    if (!respondeu) resposta.success(false)
                    respondeu = true
                }
            },
        )
        prompt.authenticate(
            BiometricPrompt.PromptInfo.Builder()
                .setTitle("Desbloquear o NEXFIS")
                .setSubtitle("Use a digital, o rosto ou o bloqueio de tela")
                .setAllowedAuthenticators(AUTENTICADORES)
                .build()
        )
    }

    private fun instalarAtualizacao(chamada: MethodCall, resposta: MethodChannel.Result) {
        val url = chamada.argument<String>("url")
        val esperado = chamada.argument<String>("sha256")?.lowercase()
        if (url == null || esperado == null || !url.startsWith("http://")) {
            resposta.error("dados", "Endereço da atualização inválido.", null)
            return
        }
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            resposta.success("permissao")
            return
        }
        Thread {
            try {
                val pasta = File(cacheDir, "atualizacao").apply { mkdirs() }
                val arquivo = File(pasta, "NEXFIS-celular.apk")
                val resumo = MessageDigest.getInstance("SHA-256")
                val conexao = URL(url).openConnection() as HttpURLConnection
                try {
                    conexao.connectTimeout = 10000
                    conexao.readTimeout = 30000
                    if (conexao.responseCode != 200) throw IllegalStateException("o NEXFIS respondeu ${conexao.responseCode}")
                    conexao.inputStream.use { entrada ->
                        arquivo.outputStream().use { saida ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                val lidos = entrada.read(buffer)
                                if (lidos < 0) break
                                resumo.update(buffer, 0, lidos)
                                saida.write(buffer, 0, lidos)
                            }
                        }
                    }
                } finally {
                    conexao.disconnect()
                }
                val obtido = resumo.digest().joinToString("") { "%02x".format(it) }
                if (obtido != esperado) {
                    arquivo.delete()
                    throw IllegalStateException("o arquivo baixado não confere (SHA-256 diferente)")
                }
                runOnUiThread {
                    val uri = FileProvider.getUriForFile(this, "$packageName.arquivos", arquivo)
                    startActivity(
                        Intent(Intent.ACTION_VIEW)
                            .setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                    resposta.success("ok")
                }
            } catch (erro: Exception) {
                runOnUiThread { resposta.error("download", erro.message ?: erro.javaClass.simpleName, null) }
            }
        }.start()
    }

    /** Arquivos (ou texto) que outro app compartilhou com o NEXFIS. */
    private fun lerCompartilhado(intent: Intent?): Map<String, Any?>? {
        if (intent == null) return null
        val acao = intent.action
        if (acao != Intent.ACTION_SEND && acao != Intent.ACTION_SEND_MULTIPLE) return null
        val uris = mutableListOf<Uri>()
        if (acao == Intent.ACTION_SEND) {
            uriDoIntent(intent)?.let { uris.add(it) }
        } else {
            uris.addAll(urisDoIntent(intent))
        }
        intent.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                val uri = clip.getItemAt(i).uri
                if (uri != null && uri !in uris) uris.add(uri)
            }
        }
        val texto = intent.getStringExtra(Intent.EXTRA_TEXT)
        // Não reprocessar o mesmo compartilhamento se a tela for recriada.
        intent.action = Intent.ACTION_MAIN
        if (uris.isEmpty() && texto == null) return null
        return mapOf("arquivos" to uris.map { descrever(it) }, "texto" to texto)
    }

    private fun descrever(uri: Uri): Map<String, Any?> {
        var nome: String? = null
        var tamanho: Long? = null
        try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        nome = cursor.getString(0)
                        if (!cursor.isNull(1)) tamanho = cursor.getLong(1)
                    }
                }
        } catch (e: Exception) {
        }
        return mapOf("uri" to uri.toString(), "nome" to (nome ?: uri.lastPathSegment ?: "arquivo"), "tamanho" to tamanho)
    }

    @Suppress("DEPRECATION")
    private fun uriDoIntent(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun urisDoIntent(intent: Intent): List<Uri> =
        (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)) ?: emptyList()

    @Suppress("DEPRECATION")
    private fun codigoDaVersao(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

    // Toque numa notificação, atalho do ícone ou compartilhamento com o app já aberto.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getStringExtra(Notificacoes.EXTRA_LINK)?.let { canal?.invokeMethod("abrirLink", it) }
        lerCompartilhado(intent)?.let { canal?.invokeMethod("compartilhado", it) }
    }

    companion object {
        private const val AUTENTICADORES =
            BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
    }
}
