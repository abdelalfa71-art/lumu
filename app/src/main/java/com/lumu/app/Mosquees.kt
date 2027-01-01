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
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Mosquées suivies : le téléphone sonne pour leurs annonces (cours, directs, janaza…), même Lumu fermée.
 * Cours : 10 minutes avant. Direct sur Lumu : au début. Sans Firebase : la liste est rafraîchie
 * par la page et toutes les 3 heures par la vérification des nouveautés.
 */
object Mosquees {
    const val CANAL = "lumu_mosquees"
    private const val PREFS = "lumu_mosquees"
    private const val URL_SB = "https://edzzikmtxeslhvowbnix.supabase.co"
    private const val CLE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVkenppa210eGVzbGh2b3dibml4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyNjE0MDIsImV4cCI6MjA5OTgzNzQwMn0.i5k6gzYSAaNQyp33LNo0pRCdH0cQuXkTiHx7DqFK6uQ"
    private val MOTS = Regex("\\b(la|le|mosquee|masjid|de|du|d)\\b")

    fun cle(m: String): String = Normalizer.normalize(m.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
        .replace(MOTS, " ").replace(Regex("[^a-z0-9]+"), " ").trim()

    /** Appelé par la page : { suivies: [...], annonces: [{id, t, titre, mosquee, genre}] } */
    fun programmer(ctx: Context, json: String) {
        val o = try { JSONObject(json) } catch (e: Exception) { return }
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("suivies", (o.optJSONArray("suivies") ?: JSONArray()).toString()).apply()
        planifier(ctx, o.optJSONArray("annonces") ?: JSONArray())
    }

    private fun planifier(ctx: Context, annonces: JSONArray) {
        val sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val fl = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        // On annule les rappels déjà posés
        (sp.getString("codes", "") ?: "").split(",").mapNotNull { it.toIntOrNull() }.forEach { c ->
            am.cancel(PendingIntent.getBroadcast(ctx, c, Intent(ctx, MosqueeAlarme::class.java), fl))
        }
        val codes = ArrayList<Int>(); val now = System.currentTimeMillis()
        for (i in 0 until minOf(annonces.length(), 40)) {
            val a = annonces.optJSONObject(i) ?: continue
            val direct = a.optString("genre") == "direct"
            val t = a.optLong("t") - if (direct) 0L else 10 * 60_000L
            if (t <= now || t > now + 8 * 86_400_000L) continue
            val code = 7000 + (a.optString("id").hashCode() and 0xFFFF)
            val pi = PendingIntent.getBroadcast(ctx, code, Intent(ctx, MosqueeAlarme::class.java)
                .putExtra("titre", a.optString("titre")).putExtra("mosquee", a.optString("mosquee")).putExtra("direct", direct).putExtra("genre", a.optString("genre")), fl)
            try {
                if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi)
                else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi)
                codes.add(code)
            } catch (e: Exception) {}
        }
        sp.edit().putString("codes", codes.joinToString(",")).apply()
    }

    /** Toutes les 3 heures (et au redémarrage) : nouvelles annonces des mosquées suivies */
    fun rafraichir(ctx: Context) {
        val sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val suivies = try { JSONArray(sp.getString("suivies", "[]")) } catch (e: Exception) { JSONArray() }
        if (suivies.length() == 0) return
        val ks = (0 until suivies.length()).map { cle(suivies.optString(it)) }.filter { it.isNotEmpty() }.toSet()
        val depuis = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
        val c = (URL("$URL_SB/rest/v1/lumu_annonces?select=id,titre,mosquee,genre,quand&quand=gt.$depuis&order=quand&limit=300").openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000; readTimeout = 20000
            setRequestProperty("apikey", CLE); setRequestProperty("Authorization", "Bearer $CLE")
        }
        val arr = try { if (c.responseCode != 200) return; JSONArray(c.inputStream.bufferedReader().readText()) } finally { c.disconnect() }
        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
        val out = JSONArray()
        for (i in 0 until arr.length()) {
            val a = arr.getJSONObject(i)
            if (cle(a.optString("mosquee")) !in ks) continue
            val t = try { iso.parse(a.optString("quand").take(19))?.time ?: continue } catch (e: Exception) { continue }
            out.put(JSONObject().put("id", a.optString("id")).put("t", t).put("titre", a.optString("titre")).put("mosquee", a.optString("mosquee")).put("genre", a.optString("genre")))
        }
        planifier(ctx, out)
    }

    fun montrer(ctx: Context, titre: String, mosquee: String, direct: Boolean, genre: String = "") {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CANAL) == null)
            nm.createNotificationChannel(NotificationChannel(CANAL, "Mosquées suivies", NotificationManager.IMPORTANCE_HIGH).apply { description = "Cours et directs des mosquées que vous suivez" })
        val ouvrir = PendingIntent.getActivity(ctx, 7001,
            Intent(ctx, MainActivity::class.java).putExtra("route", "agenda").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val t = if (genre == "dars") "📖 Dars du jour dans 10 min" else if (direct) "🔴 Le direct commence · $mosquee" else "🕌 Dans 10 min · $mosquee"
        val txt = (if (direct) "$titre — touchez pour écouter" else titre).ifBlank { "Touchez pour voir" }
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, CANAL) else @Suppress("DEPRECATION") Notification.Builder(ctx)
        b.setSmallIcon(R.drawable.ic_notif).setColor(0xFF0F7B6C.toInt()).setContentTitle(t).setContentText(txt)
            .setStyle(Notification.BigTextStyle().bigText(txt)).setContentIntent(ouvrir).setAutoCancel(true)
        try { nm.notify("mosquee", (titre + mosquee).hashCode(), b.build()) } catch (e: SecurityException) {}
    }
}

class MosqueeAlarme : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Mosquees.montrer(ctx, intent.getStringExtra("titre") ?: "", intent.getStringExtra("mosquee") ?: "", intent.getBooleanExtra("direct", false), intent.getStringExtra("genre") ?: "")
    }
}
