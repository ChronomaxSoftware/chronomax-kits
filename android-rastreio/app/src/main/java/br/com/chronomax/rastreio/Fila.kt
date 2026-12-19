package br.com.chronomax.rastreio

import android.content.Context
import br.com.chronomax.rastreio.Config.ultimoEnvio
import br.com.chronomax.rastreio.Config.ultimoErro
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Fila de pontos guardada em arquivo: sem internet (comum nas provas) nada se perde,
 * tudo vai quando a conexão voltar.
 */
object Fila {
    private const val MAX = 3000
    private const val LOTE = 200
    private val arquivo = Any()
    private val envio = Any()

    enum class Resultado { OK, VAZIA, SEM_REDE, NAO_PAREADO }

    private fun arq(c: Context) = File(c.filesDir, "fila.json")

    private fun ler(c: Context): JSONArray =
        try { JSONArray(arq(c).readText()) } catch (_: Exception) { JSONArray() }

    private fun gravar(c: Context, a: JSONArray) {
        val tmp = File(c.filesDir, "fila.tmp")
        tmp.writeText(a.toString())
        tmp.renameTo(arq(c))
    }

    fun adicionar(c: Context, ponto: JSONObject) = synchronized(arquivo) {
        val a = ler(c)
        a.put(ponto)
        while (a.length() > MAX) a.remove(0)
        gravar(c, a)
    }

    fun tamanho(c: Context): Int = synchronized(arquivo) { ler(c).length() }

    /** Envia tudo em lotes. Só tira da fila o que o servidor confirmou. */
    fun enviar(c: Context): Resultado = synchronized(envio) {
        val token = Config.token(c) ?: return Resultado.NAO_PAREADO
        var enviou = false
        while (true) {
            val lote = synchronized(arquivo) {
                val a = ler(c)
                JSONArray().also { l -> for (i in 0 until minOf(LOTE, a.length())) l.put(a.get(i)) }
            }
            if (lote.length() == 0) return if (enviou) Resultado.OK else Resultado.VAZIA
            val codigo = try {
                post(Config.servidor(c) + "/api/rastreio/ping", token,
                    JSONObject().put("versao", BuildConfigInfo.versao(c)).put("pontos", lote)
                        .put("diag", runCatching { Diagnostico.json(c) }.getOrNull()))
            } catch (e: Exception) {
                c.ultimoErro = "Sem internet: ${e.javaClass.simpleName}"
                return Resultado.SEM_REDE
            }
            when (codigo) {
                in 200..299 -> {
                    synchronized(arquivo) {
                        val a = ler(c)
                        repeat(minOf(lote.length(), a.length())) { a.remove(0) }
                        gravar(c, a)
                    }
                    c.ultimoEnvio = System.currentTimeMillis()
                    c.ultimoErro = null
                    enviou = true
                }
                401 -> {
                    Config.limparPareamento(c)
                    return Resultado.NAO_PAREADO
                }
                else -> {
                    c.ultimoErro = "Servidor respondeu $codigo"
                    return Resultado.SEM_REDE
                }
            }
        }
        @Suppress("UNREACHABLE_CODE")
        Resultado.OK
    }

    fun post(url: String, token: String?, corpo: JSONObject): Int {
        val con = URL(url).openConnection() as HttpURLConnection
        try {
            con.requestMethod = "POST"
            con.connectTimeout = 15000
            con.readTimeout = 20000
            con.doOutput = true
            con.setRequestProperty("Content-Type", "application/json")
            if (token != null) con.setRequestProperty("Authorization", "Bearer $token")
            con.outputStream.use { it.write(corpo.toString().toByteArray()) }
            return con.responseCode
        } finally {
            con.disconnect()
        }
    }

    /** POST que devolve o JSON da resposta (usado na ativação). */
    fun postJson(url: String, corpo: JSONObject): Pair<Int, JSONObject> {
        val con = URL(url).openConnection() as HttpURLConnection
        try {
            con.requestMethod = "POST"
            con.connectTimeout = 15000
            con.readTimeout = 20000
            con.doOutput = true
            con.setRequestProperty("Content-Type", "application/json")
            con.outputStream.use { it.write(corpo.toString().toByteArray()) }
            val codigo = con.responseCode
            val txt = (if (codigo in 200..299) con.inputStream else con.errorStream)?.bufferedReader()?.use { it.readText() } ?: "{}"
            return codigo to (try { JSONObject(txt) } catch (_: Exception) { JSONObject() })
        } finally {
            con.disconnect()
        }
    }
}

object BuildConfigInfo {
    fun versao(c: Context): String = try {
        c.packageManager.getPackageInfo(c.packageName, 0).versionName ?: "?"
    } catch (_: Exception) { "?" }
}
