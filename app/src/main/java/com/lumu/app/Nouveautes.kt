package com.lumu.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Nouvelles publications : toutes les 3 heures environ, le téléphone regarde s'il y a de nouveaux cours
 * et affiche UNE notification groupée (« 12 nouveaux cours… »), même si Lumu est fermé.
 * Sans compte Firebase. Jamais la nuit (22 h – 7 h) : les nouveautés de la nuit sont annoncées le matin.
 */
object Nouveautes {
    const val CANAL = "lumu_nouveautes"
    private const val PREFS = "lumu_nouveautes"
    private const val URL_SB = "https://edzzikmtxeslhvowbnix.supabase.co"
    private const val CLE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkenppa210eGVzbGh2b3dibml4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyNjE0MDIsImV4cCI6MjA5OTgzNzQwMn0.i5k6gzYSAaNQyp33LNo0pRCdH0cQuXkTiHx7DqFK6uQ"

    fun actif(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("actif", true)
    fun regler(ctx: Context, oui: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("actif", oui).apply()
        planifier(ctx)
    }

    fun planifier(ctx: Context) {
        if (BuildConfig.FLAVOR == "admin") return
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(ctx, 9100, Intent(ctx, NouveautesAlarme::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        am.cancel(pi)
        if (!actif(ctx)) return
        val sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (sp.getString("depuis", null) == null) sp.edit().putString("depuis", iso(Date())).apply() // pas d'avalanche au premier lancement
        am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 30 * 60_000L, 3 * AlarmManager.INTERVAL_HOUR, pi)
    }

    private fun iso(d: Date): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(d)

    fun verifier(ctx: Context) {
        if (!actif(ctx)) return
        val h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        if (h < 7 || h >= 22) return
        val sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val depuis = sp.getString("depuis", null) ?: iso(Date()).also { sp.edit().putString("depuis", it).apply(); return }
        val q = "select=id,title,auteur,type,published_at&status=eq.published&type=in.(audio,video,reel)&published_at=gt." +
            URLEncoder.encode(depuis, "UTF-8") + "&order=published_at.desc&limit=200"
        val c = (URL("$URL_SB/rest/v1/yt_contenus?$q").openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000; readTimeout = 20000
            setRequestProperty("apikey", CLE); setRequestProperty("Authorization", "Bearer $CLE")
        }
        val arr = try { if (c.responseCode != 200) return; JSONArray(c.inputStream.bufferedReader().readText()) } finally { c.disconnect() }
        if (arr.length() == 0) return
        val premier = arr.getJSONObject(0)
        sp.edit().putString("depuis", premier.optString("published_at", iso(Date()))).apply()
        val imams = LinkedHashMap<String, Int>()
        var videos = 0
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val a = o.optString("auteur", "").takeIf { it.isNotBlank() && it != "null" }
            if (a != null) imams[a] = (imams[a] ?: 0) + 1
            if (o.optString("type") != "audio") videos++
        }
        val n = arr.length()
        val titre: String; val texte: String
        if (n == 1) {
            titre = (if (videos > 0) "🎬 " else "🎧 ") + "Nouveau : " + premier.optString("title").take(80)
            texte = (imams.keys.firstOrNull()?.let { "$it · " } ?: "") + "Touchez pour écouter"
        } else {
            titre = "🆕 ${if (n >= 200) "200+" else n} nouveaux cours sur Lumu"
            val noms = imams.entries.sortedByDescending { it.value }.take(3).joinToString(", ") { it.key }
            texte = (if (noms.isNotBlank()) "$noms… " else "") + "Touchez pour les découvrir"
        }
        montrer(ctx, titre, texte)
    }

    private fun montrer(ctx: Context, titre: String, texte: String) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CANAL) == null)
            nm.createNotificationChannel(NotificationChannel(CANAL, "Nouvelles publications", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Nouveaux cours, rappels et vidéos sur Lumu" })
        val ouvrir = PendingIntent.getActivity(ctx, 9101,
            Intent(ctx, MainActivity::class.java).putExtra("route", "nouveautes").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, CANAL) else Notification.Builder(ctx)
        b.setSmallIcon(R.drawable.ic_notif).setColor(0xFF0F7B6C.toInt()).setContentTitle(titre).setContentText(texte)
            .setStyle(Notification.BigTextStyle().bigText(texte)).setContentIntent(ouvrir).setAutoCancel(true)
        try { nm.notify("nouveautes", 0, b.build()) } catch (e: SecurityException) {}
    }
}

class NouveautesAlarme : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val fin = goAsync()
        Thread {
            try { Nouveautes.verifier(ctx.applicationContext) } catch (e: Exception) {}
            try { Mosquees.rafraichir(ctx.applicationContext) } catch (e: Exception) {}
            fin.finish()
        }.start()
    }
}
