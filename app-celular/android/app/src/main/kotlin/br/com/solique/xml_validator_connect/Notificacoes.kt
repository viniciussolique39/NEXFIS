package br.com.solique.xml_validator_connect

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Notificações do NEXFIS: a cada 15 minutos (quando o Android permite) o celular pergunta
 * ao NEXFIS se há novidades, usando o token deste aparelho. Fora do Wi-Fi de casa a
 * consulta simplesmente falha e é tentada de novo na próxima vez.
 */
object Notificacoes {
    private const val PREFS = "nexfis_notificacoes"
    private const val CANAL = "nexfis_avisos"
    private const val TRABALHO = "nexfis-novidades"
    private const val TRABALHO_AGORA = "nexfis-novidades-agora"
    const val EXTRA_LINK = "nexfis_link"

    fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun ativa(c: Context): Boolean = prefs(c).getString("token", null) != null

    fun permitida(c: Context): Boolean =
        Build.VERSION.SDK_INT < 33 ||
            c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun ativar(c: Context, endereco: String, token: String, cursor: Long) {
        prefs(c).edit()
            .putString("endereco", endereco.trimEnd('/'))
            .putString("token", token)
            .putLong("cursor", cursor)
            .remove("ultimaConsulta")
            .remove("ultimoResultado")
            .apply()
        agendar(c, ExistingPeriodicWorkPolicy.UPDATE)
    }

    private fun agendar(c: Context, politica: ExistingPeriodicWorkPolicy) {
        val pedido = PeriodicWorkRequestBuilder<NovidadesWorker>(15, TimeUnit.MINUTES)
            .setConstraints(rede())
            .build()
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(TRABALHO, politica, pedido)
    }

    /** Ao abrir o app: garante que a consulta periódica existe (atualização do app ou "forçar parada" a apagam). */
    fun garantirAgendamento(c: Context) {
        if (!ativa(c)) return
        try {
            agendar(c, ExistingPeriodicWorkPolicy.KEEP)
        } catch (e: Exception) {
        }
    }

    /** Guarda quando foi a última consulta ao NEXFIS e o resultado (mostrado na tela Notificações). */
    fun registrarConsulta(c: Context, resultado: String) {
        if (!ativa(c)) return
        prefs(c).edit().putLong("ultimaConsulta", System.currentTimeMillis()).putString("ultimoResultado", resultado).apply()
    }

    /** O Android deixa o NEXFIS consultar em segundo plano sem economia de bateria? */
    fun bateriaLivre(c: Context): Boolean {
        val energia = c.getSystemService(android.os.PowerManager::class.java) ?: return true
        return energia.isIgnoringBatteryOptimizations(c.packageName)
    }

    fun verificarAgora(c: Context) {
        val pedido = OneTimeWorkRequestBuilder<NovidadesWorker>().setConstraints(rede()).build()
        WorkManager.getInstance(c).enqueueUniqueWork(TRABALHO_AGORA, ExistingWorkPolicy.REPLACE, pedido)
    }

    /** Desliga neste celular; com [avisarServidor], o token também deixa de valer no NEXFIS. */
    fun desligar(c: Context, avisarServidor: Boolean) {
        val p = prefs(c)
        val endereco = p.getString("endereco", null)
        val token = p.getString("token", null)
        p.edit().clear().apply()
        try {
            WorkManager.getInstance(c).cancelUniqueWork(TRABALHO)
            WorkManager.getInstance(c).cancelUniqueWork(TRABALHO_AGORA)
        } catch (e: Exception) {
            // Sem trabalho agendado não há o que cancelar; ligar de novo mostra o erro, se houver.
        }
        if (avisarServidor && endereco != null && token != null) {
            Thread {
                try {
                    requisicao("$endereco/api/app/dispositivo", token, "DELETE")
                } catch (e: Exception) {
                }
            }.start()
        }
    }

    private fun rede(): Constraints =
        Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun requisicao(url: String, token: String, metodo: String): Pair<Int, String> {
        val conexao = URL(url).openConnection() as HttpURLConnection
        try {
            conexao.requestMethod = metodo
            conexao.connectTimeout = 8000
            conexao.readTimeout = 15000
            conexao.setRequestProperty("Authorization", "Bearer $token")
            conexao.setRequestProperty("Accept", "application/json")
            val status = conexao.responseCode
            val fluxo = if (status >= 400) conexao.errorStream else conexao.inputStream
            val corpo = fluxo?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            return Pair(status, corpo)
        } finally {
            conexao.disconnect()
        }
    }

    @Suppress("DEPRECATION")
    private fun construtor(c: Context): Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, CANAL) else Notification.Builder(c)

    fun mostrar(c: Context, id: Int, titulo: String, texto: String, link: String?) {
        if (!permitida(c)) return
        val gerenciador = c.getSystemService(NotificationManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= 26) {
            val canal = NotificationChannel(CANAL, "Avisos do NEXFIS", NotificationManager.IMPORTANCE_DEFAULT)
            canal.description = "Validações concluídas e alertas de segurança"
            gerenciador.createNotificationChannel(canal)
        }
        val abrir = Intent(c, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (link != null) putExtra(EXTRA_LINK, link)
        }
        val pendente = PendingIntent.getActivity(
            c,
            id,
            abrir,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notificacao = construtor(c)
            .setSmallIcon(R.drawable.ic_stat_nexfis)
            .setColor(0xFFFF8906.toInt())
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto))
            .setContentIntent(pendente)
            .setAutoCancel(true)
            .build()
        gerenciador.notify(id, notificacao)
    }
}

class NovidadesWorker(contexto: Context, parametros: WorkerParameters) : Worker(contexto, parametros) {
    override fun doWork(): Result {
        val c = applicationContext
        val prefs = Notificacoes.prefs(c)
        val endereco = prefs.getString("endereco", null) ?: return Result.success()
        val token = prefs.getString("token", null) ?: return Result.success()
        var cursor = prefs.getLong("cursor", 0L)
        try {
            for (pagina in 0 until 3) {
                val (status, corpo) = Notificacoes.requisicao("$endereco/api/app/novidades?desde=$cursor", token, "GET")
                if (status == 401 && corpo.contains("DEVICE_REVOKED")) {
                    Notificacoes.desligar(c, false)
                    Notificacoes.mostrar(
                        c,
                        1,
                        "Notificações desligadas",
                        "Este celular foi desconectado do NEXFIS. Para voltar a receber avisos, ative de novo no app.",
                        null,
                    )
                    return Result.success()
                }
                if (status != 200) {
                    Notificacoes.registrarConsulta(c, "o NEXFIS respondeu $status")
                    return Result.success()
                }
                val dados = JSONObject(corpo)
                val itens = dados.getJSONArray("itens")
                val total = itens.length()
                // Muitas novidades de uma vez viram um único aviso.
                if (total > 4) {
                    Notificacoes.mostrar(c, 2, "$total novidades no NEXFIS", "Abra o app para ver as validações e os alertas.", null)
                } else {
                    for (i in 0 until total) {
                        val item = itens.getJSONObject(i)
                        val validacao = item.optString("validacao", "")
                        Notificacoes.mostrar(
                            c,
                            1000 + (item.optLong("seq", i.toLong()) % 100000).toInt(),
                            item.optString("titulo", "NEXFIS"),
                            item.optString("texto", ""),
                            if (validacao.isNotEmpty() && validacao != "null") "validacao:$validacao" else null,
                        )
                    }
                }
                cursor = dados.getLong("cursor")
                Notificacoes.registrarConsulta(c, if (total == 0) "sem novidades" else "$total aviso(s) mostrado(s)")
                // Só grava se as notificações continuam ligadas (a pessoa pode ter desligado agora).
                if (Notificacoes.ativa(c)) prefs.edit().putLong("cursor", cursor).apply()
                if (!dados.optBoolean("mais", false)) break
            }
        } catch (e: Exception) {
            // Fora do Wi-Fi de casa ou computador desligado: tenta de novo na próxima rodada.
            Notificacoes.registrarConsulta(c, "sem conexão com o NEXFIS")
        }
        return Result.success()
    }
}
