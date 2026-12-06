package br.com.solique.xml_validator_connect

import android.app.Application
import android.os.Build
import androidx.work.Configuration
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.util.Date

/**
 * Aplicativo NEXFIS.
 * - Guarda o erro se o app fechar sozinho; na próxima abertura ele aparece na tela.
 * - O WorkManager (notificações) só é ligado quando for usado, e não na abertura do app.
 */
class NexfisApp : Application(), Configuration.Provider {
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().build()

    override fun onCreate() {
        super.onCreate()
        val anterior = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { linha, erro ->
            try {
                val texto = StringWriter()
                erro.printStackTrace(PrintWriter(texto))
                File(filesDir, ARQUIVO_ERRO).writeText(
                    "${Date()} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) · " +
                        "${Build.MANUFACTURER} ${Build.MODEL}\n\n$texto".take(12000)
                )
            } catch (e: Exception) {
            }
            anterior?.uncaughtException(linha, erro)
        }
        // Notificações ligadas: confere se a consulta periódica continua agendada.
        Notificacoes.garantirAgendamento(this)
    }


    companion object {
        const val ARQUIVO_ERRO = "ultimo-erro.txt"
    }
}
