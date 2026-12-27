package br.com.chronomax.rastreio

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.os.Build
import android.os.SystemClock
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import org.json.JSONObject
import java.security.MessageDigest
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Travas do aparelho da empresa. Só funcionam com o app como "Dono do dispositivo" e só
 * entram depois que a senha de administrador (definida no Kits) chegou ao celular — sem
 * ela não haveria como destravar.
 */
object Trava {
    private const val TAG = "Trava"
    const val MIN_LIBERADO = 30L
    private const val TENTATIVAS = 5
    private const val MIN_BLOQUEIO = 15L

    private fun p(c: Context) = c.getSharedPreferences("trava", Context.MODE_PRIVATE)
    private fun dpm(c: Context) = c.getSystemService(DevicePolicyManager::class.java)
    private fun admin(c: Context) = ComponentName(c, DonoReceiver::class.java)
    private fun boot(c: Context) = Settings.Global.getInt(c.contentResolver, Settings.Global.BOOT_COUNT, -1)

    fun ehDono(c: Context): Boolean = dpm(c).isDeviceOwnerApp(c.packageName)
    fun temSenha(c: Context): Boolean = p(c).getString("hash", null) != null

    /** Identifica qual senha está no celular (começo do sal, não é segredo) para o Kits conferir. */
    fun idSenha(c: Context): String? = p(c).getString("sal", null)?.take(8)

    fun travado(c: Context): Boolean = ehDono(c) && p(c).getBoolean("travado", false)

    // Prazo contado pelo tempo ligado, não pelo relógio (que dá para mudar). Reiniciar trava de novo.
    private fun liberadoAte(c: Context): Long =
        if (p(c).getInt("liberado_boot", -2) == boot(c)) p(c).getLong("liberado_ate", 0) else 0

    fun minutosLiberado(c: Context): Long =
        ((liberadoAte(c) - SystemClock.elapsedRealtime() + 59_999) / 60_000).coerceAtLeast(0)

    // ── Senha ──

    /** Guarda a verificação da senha que veio do Kits (sal + iterações + hash PBKDF2). true = senha nova. */
    fun receberSenha(c: Context, o: JSONObject?): Boolean {
        if (o == null) return false
        val sal = o.optString("sal")
        val hash = o.optString("hash")
        val iter = o.optInt("iter")
        val hex = Regex("[0-9a-f]+")
        if (sal.length < 32 || !hex.matches(sal) || hash.length != 64 || !hex.matches(hash) || iter !in 10_000..2_000_000) return false
        if (sal == p(c).getString("sal", null) && hash == p(c).getString("hash", null)) return false
        p(c).edit().putString("sal", sal).putString("hash", hash).putInt("iter", iter)
            .remove("falhas").remove("bloqueio_ate").remove("bloqueio_boot").commit()
        aplicar(c)
        return true
    }

    /** Minutos que faltam para poder tentar a senha de novo (0 = pode tentar). */
    fun minutosBloqueio(c: Context): Long {
        if (!p(c).contains("bloqueio_ate")) return 0
        if (p(c).getInt("bloqueio_boot", -2) != boot(c)) iniciarBloqueio(c) // reiniciou para fugir da espera: recomeça
        val falta = p(c).getLong("bloqueio_ate", 0) - SystemClock.elapsedRealtime()
        if (falta > 0) return (falta + 59_999) / 60_000
        p(c).edit().remove("bloqueio_ate").remove("bloqueio_boot").remove("falhas").commit()
        return 0
    }

    private fun iniciarBloqueio(c: Context) {
        p(c).edit().putInt("bloqueio_boot", boot(c))
            .putLong("bloqueio_ate", SystemClock.elapsedRealtime() + MIN_BLOQUEIO * 60_000).commit()
    }

    /** Confere a senha (lento de propósito: rodar fora da main thread). */
    @Synchronized
    fun conferirSenha(c: Context, senha: String): Boolean {
        if (minutosBloqueio(c) > 0) return false
        val sal = p(c).getString("sal", null) ?: return false
        val hash = p(c).getString("hash", null) ?: return false
        // Conta a falha antes de conferir: fechar o app no meio não dá tentativa de graça
        val falhas = p(c).getInt("falhas", 0) + 1
        p(c).edit().putInt("falhas", falhas).commit()
        val chave = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(senha.toCharArray(), bytes(sal), p(c).getInt("iter", 0), 256)).encoded
        if (MessageDigest.isEqual(chave, bytes(hash))) {
            p(c).edit().remove("falhas").commit()
            return true
        }
        if (falhas >= TENTATIVAS) iniciarBloqueio(c)
        return false
    }

    private fun bytes(hex: String) = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    // ── Travas ──

    private val restricoes: List<String>
        get() = listOfNotNull(
            UserManager.DISALLOW_FACTORY_RESET,
            UserManager.DISALLOW_SAFE_BOOT,
            UserManager.DISALLOW_ADD_USER,
            if (Build.VERSION.SDK_INT >= 28) UserManager.DISALLOW_CONFIG_LOCATION else null,
        )

    /** Deixa o celular no estado certo (travado ou liberado). Pode chamar quantas vezes quiser. */
    @Synchronized
    fun aplicar(c: Context) {
        if (!ehDono(c)) return
        liberarPermissoes(c)
        if (!temSenha(c)) return
        if (minutosLiberado(c) > 0) soltar(c) else travar(c)
    }

    /** Como dono, o app concede as próprias permissões (e o usuário não consegue tirar). */
    private fun liberarPermissoes(c: Context) {
        val lista = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 29) lista += Manifest.permission.ACCESS_BACKGROUND_LOCATION
        if (Build.VERSION.SDK_INT >= 33) lista += Manifest.permission.POST_NOTIFICATIONS
        lista.forEach {
            tentar("permissão $it") {
                dpm(c).setPermissionGrantState(admin(c), c.packageName, it, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED)
            }
        }
    }

    private fun travar(c: Context) {
        val d = dpm(c)
        val a = admin(c)
        var ok = tentar("desinstalar") { d.setUninstallBlocked(a, c.packageName, true) }
        restricoes.forEach { r -> ok = tentar(r) { d.addUserRestriction(a, r) } && ok }
        if (Build.VERSION.SDK_INT >= 30) {
            // Sem "Forçar parada" nem "Limpar dados" (antes do Android 11 o sistema já bloqueia para o dono)
            ok = tentar("forçar parada") { d.setUserControlDisabledPackages(a, listOf(c.packageName)) } && ok
        }
        if (!c.getSystemService(LocationManager::class.java).let { Build.VERSION.SDK_INT < 28 || it.isLocationEnabled }) {
            tentar("ligar localização") {
                if (Build.VERSION.SDK_INT >= 30) d.setLocationEnabled(a, true)
                @Suppress("DEPRECATION")
                if (Build.VERSION.SDK_INT < 30)
                    d.setSecureSetting(a, Settings.Secure.LOCATION_MODE, Settings.Secure.LOCATION_MODE_HIGH_ACCURACY.toString())
            }
        }
        tentar("mensagem") {
            d.setShortSupportMessage(a, "Aparelho da Chronomax. Para liberar, fale com o escritório.")
        }
        p(c).edit().putBoolean("travado", ok).commit()
    }

    private fun soltar(c: Context) {
        val d = dpm(c)
        val a = admin(c)
        tentar("desinstalar") { d.setUninstallBlocked(a, c.packageName, false) }
        restricoes.forEach { r -> tentar(r) { d.clearUserRestriction(a, r) } }
        if (Build.VERSION.SDK_INT >= 30) tentar("forçar parada") { d.setUserControlDisabledPackages(a, emptyList()) }
        p(c).edit().putBoolean("travado", false).commit()
    }

    private inline fun tentar(nome: String, acao: () -> Unit): Boolean = try {
        acao()
        true
    } catch (e: Exception) {
        Log.w(TAG, "Não consegui aplicar: $nome", e)
        false
    }

    // ── Ações do administrador (chamar só depois de conferirSenha) ──

    fun liberarPorUmTempo(c: Context) {
        val ate = SystemClock.elapsedRealtime() + MIN_LIBERADO * 60_000
        p(c).edit().putInt("liberado_boot", boot(c)).putLong("liberado_ate", ate).commit()
        aplicar(c)
        val pi = PendingIntent.getBroadcast(
            c, 8, Intent(c, TravaReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val am = c.getSystemService(AlarmManager::class.java)
        try {
            if (Agendador.podeAlarmeExato(c)) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, ate + 1000, pi)
            else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, ate + 1000, pi)
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, ate + 1000, pi)
        }
    }

    fun travarAgora(c: Context) {
        p(c).edit().remove("liberado_boot").remove("liberado_ate").commit()
        aplicar(c)
    }

    /** Tira as travas e deixa de ser dono: a partir daí o app pode ser desinstalado normalmente. */
    @Synchronized
    fun deixarDeSerDono(c: Context): Boolean {
        soltar(c)
        @Suppress("DEPRECATION")
        return tentar("deixar de ser dono") { dpm(c).clearDeviceOwnerApp(c.packageName) } && !ehDono(c)
    }
}
