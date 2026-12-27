package br.com.chronomax.rastreio

import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import org.json.JSONObject

/** O que está liberado no celular — vai junto de cada envio para o Kits avisar o que falta. */
object Diagnostico {
    fun json(c: Context): JSONObject = JSONObject()
        .put("localizacao", Localizacao.temPermissao(c))
        .put("tempo_todo", Localizacao.temSegundoPlano(c))
        .put("gps_ligado", Localizacao.ligada(c))
        .put("bateria_livre", c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName))
        .put("alarme_exato", Agendador.podeAlarmeExato(c))
        .put("notificacao", c.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
        .put("android", Build.VERSION.SDK_INT)
        .put("dono", Trava.ehDono(c))
        .put("travado", Trava.travado(c))
        .put("senha", Trava.idSenha(c))
}
