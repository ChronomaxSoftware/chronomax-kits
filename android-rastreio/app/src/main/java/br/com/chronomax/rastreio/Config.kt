package br.com.chronomax.rastreio

import android.content.Context

/** Pareamento e estado guardados no celular. */
object Config {
    const val SERVIDOR_PADRAO = "https://chronomax-kits-pi.vercel.app"
    const val INTERVALO_MIN = 15L

    private fun p(c: Context) = c.getSharedPreferences("rastreio", Context.MODE_PRIVATE)

    fun servidor(c: Context): String = p(c).getString("servidor", null) ?: SERVIDOR_PADRAO
    fun token(c: Context): String? = p(c).getString("token", null)
    fun patrimonio(c: Context): String? = p(c).getString("patrimonio", null)
    fun pareado(c: Context) = token(c) != null

    fun salvarPareamento(c: Context, servidor: String, token: String, patrimonio: String) {
        p(c).edit().putString("servidor", servidor).putString("token", token)
            .putString("patrimonio", patrimonio).remove("erro").apply()
    }

    fun limparPareamento(c: Context) {
        p(c).edit().remove("token").putString("erro", "Pareamento removido no Kits. Gere um código novo.").apply()
    }

    var Context.ultimoEnvio: Long
        get() = p(this).getLong("ultimo_envio", 0)
        set(v) = p(this).edit().putLong("ultimo_envio", v).apply()

    var Context.ultimoErro: String?
        get() = p(this).getString("erro", null)
        set(v) = p(this).edit().putString("erro", v).apply()

    /** Quando foi a última coleta de posição (relógio do celular), usado pela reserva VigiaJob. */
    var Context.ultimaColetaEm: Long
        get() = p(this).getLong("ultima_coleta", 0)
        set(v) = p(this).edit().putLong("ultima_coleta", v).apply()

    /** Número de boots do Android na última vez que registramos "ligou" (evita repetir). */
    var Context.ultimoBoot: Int
        get() = p(this).getInt("ultimo_boot", -1)
        set(v) = p(this).edit().putInt("ultimo_boot", v).apply()
}
